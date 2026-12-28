"""Per-user simulator session state, async build runner, and bounded TTL manager."""

import asyncio
from collections import OrderedDict
import os
from pathlib import Path
import re
import tempfile
import time
from uuid import uuid4

from rv32i import Simulator
from rv32i.branch_predictor import VALID_BRANCH_PREDICTORS
from rv32i.builder import (
    ARCH_OPTIONS,
    DEFAULT_ARCH,
    DEFAULT_LINK_MODE,
    DEFAULT_LINKER_SCRIPT,
    LINK_MODE_LINKER,
    LINK_MODE_NO_LINKER,
    ToolchainError,
    build,
    get_disassembly,
    get_source_line_map,
)
from rv32i.cache import WORD_BYTES
from rv32i.constants import ABI_NAME, CSR_ADDR
from rv32i.elf_loader import load_elf
from rv32i.exceptions import TrapException

from gui.decode_panel import build_decode_data
from gui.example_programs import (
    DEFAULT_EXAMPLE_ID,
    EXAMPLE_PROGRAMS,
    EXAMPLE_PROGRAMS_BY_ID,
)
from gui.pipeline_control import (
    assembly_highlight_pc,
    can_advance,
    current_breakpoint_pc,
    cycle_limit_reached,
    mode_cycle_limit,
)

_CSR_NAMES = {addr: name for name, addr in CSR_ADDR.items()}
_SYMBOL_RE = re.compile(r"^([0-9a-fA-F]+)\s+<(.+)>:$")
_INSN_RE = re.compile(r"^\s*([0-9a-fA-F]+):\s*(\S+)(?:\s+(.*))?$")


def parse_disassembly_structured(
    text: str, source_lines: dict[int, dict] | None = None
) -> tuple[list[dict], dict[int, int]]:
    """Parse objdump text into structured rows and a pc->row_index map."""
    rows: list[dict] = []
    pc_to_row: dict[int, int] = {}
    line_map = source_lines or {}

    for raw in text.splitlines():
        if re.match(r"\s*Disassembly of section\s+(.+):\s*$", raw):
            continue
        if not raw.strip() or "file format" in raw:
            continue
        sym_m = _SYMBOL_RE.match(raw.strip())
        if sym_m:
            rows.append(
                {
                    "kind": "symbol",
                    "addr": int(sym_m.group(1), 16),
                    "label": sym_m.group(2),
                    "mnemonic": None,
                    "operands": None,
                    "source_line": None,
                }
            )
            continue
        insn_m = _INSN_RE.match(raw)
        if insn_m:
            addr = int(insn_m.group(1), 16)
            pc_to_row[addr] = len(rows)
            loc = line_map.get(addr)
            rows.append(
                {
                    "kind": "inst",
                    "addr": addr,
                    "label": None,
                    "mnemonic": insn_m.group(2),
                    "operands": (insn_m.group(3) or "").strip(),
                    "source_line": loc["line"] if loc else None,
                }
            )
            continue
        rows.append(
            {
                "kind": "raw",
                "addr": None,
                "label": raw.strip(),
                "mnemonic": None,
                "operands": None,
                "source_line": None,
            }
        )
    return rows, pc_to_row


def compile_source_blocking(
    source_code: str,
    source_language: str,
    arch: str,
    link_mode: str,
    linker_script_text: str | None,
) -> dict:
    """Compile C or assembly source in an isolated temporary directory."""
    suffix = ".c" if source_language == "c" else ".s"
    with tempfile.TemporaryDirectory(prefix="rv32i-sess-") as tmpdir:
        src_path = os.path.join(tmpdir, f"program{suffix}")
        with open(src_path, "w", encoding="utf-8") as fh:
            fh.write(source_code)

        ld_path: str | None = None
        if link_mode == LINK_MODE_LINKER and linker_script_text:
            ld_path = os.path.join(tmpdir, "custom.ld")
            with open(ld_path, "w", encoding="utf-8") as fh:
                fh.write(linker_script_text)

        build_res = build(
            src_path,
            march=arch,
            link_mode=link_mode,
            linker_script=ld_path,
        )
        elf_path = build_res["elf_file"]
        bin_path = build_res["bin_file"]
        elf_info = load_elf(elf_path)
        disasm_text = get_disassembly(elf_path)
        try:
            source_lines = get_source_line_map(elf_path)
        except ToolchainError:
            source_lines = {}
        return {
            "elf_info": elf_info,
            "bin_file": bin_path,
            "disasm_text": disasm_text,
            "source_lines": source_lines,
        }


class SimulatorSession:
    """Encapsulates one user's simulator instance, build config, and diff tracking."""

    def __init__(self, session_id: str) -> None:
        self.session_id = session_id
        self.last_active = time.monotonic()
        self.sim = Simulator(verbose_decoder=False, trace=False, max_cycles=500)
        self.max_cycles_base: int = self.sim.max_cycles
        self.mode: str = "single"
        self.program_ready: bool = False
        self.status: str = "Ready"
        self.status_tone: str = "info"

        self.example_id: str = DEFAULT_EXAMPLE_ID
        self.source_language: str = "c"
        self.arch: str = DEFAULT_ARCH
        self.link_mode: str = DEFAULT_LINK_MODE
        self.source_code: str = ""
        self.linker_script: str = Path(DEFAULT_LINKER_SCRIPT).read_text(encoding="utf-8")

        self.disasm_rows: list[dict] = []
        self.pc_to_row: dict[int, int] = {}
        self.diagnostics: list[dict] = []

        self.mem_snapshot: dict[int, bytes] = {}
        self.init_sp: int = 0x7FFFFFF0
        self.init_gp: int | None = None

        self.prev_registers: tuple[int, ...] = tuple(self.sim.proc.registers)
        self.prev_csrs: dict[int, int] = self.sim.csr_snapshot()
        self.prev_mem_bytes: dict[int, int] = {}
        self.changed_registers: set[int] = set()
        self.changed_csrs: set[int] = set()
        self.changed_mem_addrs: set[int] = set()

        self.input_queue: list[str] = []
        self.last_breakpoint_passed: int | None = None

        self.mem_base_addr: int = 0x00010000
        self.mem_follow_pc: bool = True
        self.cache_view: str = "D"
        self.cache_page: int = 0
        self.cache_lookup_set: int = -1

    def touch(self) -> None:
        self.last_active = time.monotonic()

    def pop_console_input(self) -> str:
        if self.input_queue:
            return self.input_queue.pop(0)
        return ""

    def push_console_input(self, text: str) -> None:
        self.touch()
        for ch in text:
            self.input_queue.append(ch)
        if self.input_queue and self.sim.waiting_for_input:
            self.sim.resume_input()

    def snapshot_deltas(self) -> None:
        cur_regs = tuple(self.sim.proc.registers)
        self.changed_registers = {
            i for i in range(32) if cur_regs[i] != self.prev_registers[i]
        }
        self.prev_registers = cur_regs

        cur_csrs = self.sim.csr_snapshot()
        self.changed_csrs = {
            addr for addr, val in cur_csrs.items() if self.prev_csrs.get(addr) != val
        }
        self.prev_csrs = cur_csrs

        self.changed_mem_addrs = set()
        for addr in range(self.mem_base_addr, self.mem_base_addr + 128):
            val = self.sim.mem.peek_byte(addr & 0xFFFFFFFF)
            prev = self.prev_mem_bytes.get(addr)
            if prev is not None and prev != val:
                self.changed_mem_addrs.add(addr)
            self.prev_mem_bytes[addr] = val

    def reset_deltas(self) -> None:
        self.prev_registers = tuple(self.sim.proc.registers)
        self.prev_csrs = self.sim.csr_snapshot()
        self.changed_registers = set()
        self.changed_csrs = set()
        self.changed_mem_addrs = set()
        self.prev_mem_bytes = {
            addr: self.sim.mem.peek_byte(addr & 0xFFFFFFFF)
            for addr in range(self.mem_base_addr, self.mem_base_addr + 128)
        }

    async def compile(
        self,
        source_code: str,
        *,
        source_language: str | None = None,
        arch: str | None = None,
        link_mode: str | None = None,
        linker_script: str | None = None,
        example_id: str | None = None,
    ) -> dict:
        self.touch()
        if source_language in ("c", "assembly"):
            self.source_language = source_language
        if arch is not None:
            self.arch = arch
        if link_mode in (LINK_MODE_NO_LINKER, LINK_MODE_LINKER):
            self.link_mode = link_mode
        if linker_script is not None:
            self.linker_script = linker_script
        if example_id is not None:
            self.example_id = example_id
        self.source_code = source_code

        if not source_code.strip():
            self.program_ready = False
            self.diagnostics = [
                {
                    "file": f"program.{ 'c' if self.source_language == 'c' else 's' }",
                    "line": 1,
                    "column": 1,
                    "severity": "error",
                    "message": "Source editor is empty",
                }
            ]
            self.status = "Editor is empty"
            self.status_tone = "error"
            return self.state_payload()

        try:
            compiled = await asyncio.to_thread(
                compile_source_blocking,
                self.source_code,
                self.source_language,
                self.arch,
                self.link_mode,
                self.linker_script if self.link_mode == LINK_MODE_LINKER else None,
            )
        except ToolchainError as exc:
            self.program_ready = False
            self.diagnostics = list(exc.diagnostics)
            first_msg = exc.diagnostics[0]["message"] if exc.diagnostics else str(exc)
            self.status = f"Compile error: {first_msg}"
            self.status_tone = "error"
            return self.state_payload()
        except Exception as exc:
            self.program_ready = False
            self.diagnostics = []
            self.status = f"Compile error: {exc}"
            self.status_tone = "error"
            return self.state_payload()

        elf_info = compiled["elf_info"]
        self.sim.max_cycles = mode_cycle_limit(
            self.max_cycles_base, current_cycles=0, retired=0, mode=self.mode
        )
        self.sim.load_program(
            compiled["bin_file"],
            elf_info,
            on_console_read=self.pop_console_input,
        )
        self.mem_snapshot = self.sim.memory_snapshot()
        self.init_sp = elf_info["stack_top"]
        self.init_gp = elf_info.get("global_pointer")
        self.disasm_rows, self.pc_to_row = parse_disassembly_structured(
            compiled["disasm_text"],
            compiled["source_lines"],
        )
        self.diagnostics = []
        self.input_queue.clear()
        self.last_breakpoint_passed = None
        self.program_ready = True
        self.mem_base_addr = elf_info["entry_point"] & ~0xF
        self.mem_follow_pc = True
        self.reset_deltas()
        self.status = f"Compiled OK (entry 0x{elf_info['entry_point']:08x})"
        self.status_tone = "ok"
        return self.state_payload()

    def reset_program(self) -> dict:
        self.touch()
        if not self.program_ready:
            self.status = "No compiled program to reset"
            self.status_tone = "warn"
            return self.state_payload()
        self.sim.max_cycles = mode_cycle_limit(
            self.max_cycles_base, current_cycles=0, retired=0, mode=self.mode
        )
        self.sim.restore_memory(self.mem_snapshot)
        self.sim.reset(pc=self.sim.entry_point)
        self.sim.proc.write_register(2, self.init_sp)
        if self.init_gp is not None:
            self.sim.proc.write_register(3, self.init_gp)
        self.sim.console_buffer.clear()
        self.input_queue.clear()
        self.last_breakpoint_passed = None
        self.mem_base_addr = self.sim.entry_point & ~0xF
        self.reset_deltas()
        self.status = "Reset"
        self.status_tone = "info"
        return self.state_payload()

    def step_once(self, *, ignore_breakpoint: bool = False) -> dict:
        self.touch()
        if not self.program_ready:
            self.status = "Compile a program before stepping"
            self.status_tone = "warn"
            return self.state_payload()

        if cycle_limit_reached(self.sim, self.mode):
            self.status = "Maximum cycle budget reached"
            self.status_tone = "warn"
            return self.state_payload()

        if not can_advance(self.sim, self.mode):
            self.status = "Halted"
            self.status_tone = "info"
            return self.state_payload()

        if self.sim.waiting_for_input:
            self.status = "Waiting for terminal input"
            self.status_tone = "info"
            return self.state_payload()

        bp_pc = current_breakpoint_pc(self.sim, self.mode)
        if not ignore_breakpoint and bp_pc is not None and bp_pc != self.last_breakpoint_passed:
            hit = self.sim.check_breakpoint(bp_pc)
            if hit is not None:
                self.last_breakpoint_passed = bp_pc
                self.status = f"Breakpoint hit @ 0x{bp_pc:08x}"
                self.status_tone = "warn"
                return self.state_payload()

        self.last_breakpoint_passed = None
        try:
            if self.mode == "single":
                self.sim.step()
            elif self.mode == "multi":
                self.sim.step_clk()
            else:
                self.sim.step_pipe()
        except (TrapException, Exception) as exc:
            self.status = f"Execution error: {exc}"
            self.status_tone = "error"
            self.snapshot_deltas()
            return self.state_payload()

        if self.mem_follow_pc:
            self.mem_base_addr = self.sim.proc.read_pc() & ~0xF
        self.snapshot_deltas()

        stop = self.sim.last_debug_stop
        if stop and stop.get("reason") == "watchpoint":
            self.status = f"Watchpoint hit ({stop['kind']} {stop['target']})"
            self.status_tone = "warn"
        elif self.sim.waiting_for_input:
            self.status = "Waiting for terminal input"
            self.status_tone = "info"
        elif not can_advance(self.sim, self.mode):
            self.status = "Halted"
            self.status_tone = "ok"
        elif cycle_limit_reached(self.sim, self.mode):
            self.status = "Maximum cycle budget reached"
            self.status_tone = "warn"
        elif self.mode == "single":
            self.status = f"Stepped to 0x{self.sim.proc.read_pc():08x}"
            self.status_tone = "info"
        else:
            self.status = f"{'Pipeline' if self.mode == 'pipe' else 'Multi-cycle'}: one clock advanced"
            self.status_tone = "info"
        return self.state_payload()

    def step_back(self) -> dict:
        self.touch()
        if not self.sim.step_back():
            self.status = "At initial state"
            self.status_tone = "info"
            return self.state_payload()
        self.last_breakpoint_passed = None
        if self.mem_follow_pc:
            self.mem_base_addr = self.sim.proc.read_pc() & ~0xF
        self.reset_deltas()
        self.status = f"Rewound to cycle {self.sim.proc.cycles}"
        self.status_tone = "info"
        return self.state_payload()

    def run_batch(self, max_steps: int = 500) -> dict:
        """Advance up to ``max_steps`` stopping on halt, breakpoint, watchpoint, or input wait."""
        self.touch()
        if not self.program_ready:
            self.status = "Compile a program before running"
            self.status_tone = "warn"
            return self.state_payload()

        steps = max(1, min(int(max_steps), 5000))
        for i in range(steps):
            if cycle_limit_reached(self.sim, self.mode):
                self.status = "Maximum cycle budget reached"
                self.status_tone = "warn"
                break
            if not can_advance(self.sim, self.mode):
                self.status = "Halted"
                self.status_tone = "ok"
                break
            if self.sim.waiting_for_input:
                self.status = "Waiting for terminal input"
                self.status_tone = "info"
                break

            bp_pc = current_breakpoint_pc(self.sim, self.mode)
            if bp_pc is not None and (i > 0 or bp_pc != self.last_breakpoint_passed):
                hit = self.sim.check_breakpoint(bp_pc)
                if hit is not None:
                    self.last_breakpoint_passed = bp_pc
                    self.status = f"Breakpoint hit @ 0x{bp_pc:08x}"
                    self.status_tone = "warn"
                    break

            self.last_breakpoint_passed = None
            if self.mode == "single":
                self.sim.step()
            elif self.mode == "multi":
                self.sim.step_clk()
            else:
                self.sim.step_pipe()

            if self.sim.last_debug_stop and self.sim.last_debug_stop.get("reason") == "watchpoint":
                stop = self.sim.last_debug_stop
                self.status = f"Watchpoint hit ({stop['kind']} {stop['target']})"
                self.status_tone = "warn"
                break
            if self.sim.waiting_for_input:
                self.status = "Waiting for terminal input"
                self.status_tone = "info"
                break
            if not can_advance(self.sim, self.mode):
                self.status = "Halted"
                self.status_tone = "ok"
                break

        if self.mem_follow_pc:
            self.mem_base_addr = self.sim.proc.read_pc() & ~0xF
        self.snapshot_deltas()
        return self.state_payload()

    def configure(self, payload: dict) -> dict:
        self.touch()
        new_mode = payload.get("mode")
        if new_mode in ("single", "multi", "pipe") and new_mode != self.mode:
            self.mode = new_mode
            self.sim.max_cycles = mode_cycle_limit(
            self.max_cycles_base, current_cycles=0, retired=0, mode=self.mode
        )
            if self.program_ready:
                self.reset_program()
            self.status = f"{new_mode.capitalize()} mode"
            self.status_tone = "info"

        fwd = payload.get("forwarding")
        bp = payload.get("branch_predict")
        if fwd is not None or bp is not None:
            self.sim.configure_pipeline(
                forwarding=fwd,
                branch_predict=bp if bp in VALID_BRANCH_PREDICTORS else None,
            )

        i_stall = payload.get("icache_miss_stall")
        d_stall = payload.get("dcache_miss_stall")
        if i_stall is not None or d_stall is not None:
            self.sim.configure_cache_stalls(
                self.sim.icache_miss_stall if i_stall is None else int(i_stall),
                self.sim.dcache_miss_stall if d_stall is None else int(d_stall),
            )

        ic = payload.get("icache")
        if isinstance(ic, dict):
            self.sim.configure_icache(
                total_size=int(ic.get("total_size", self.sim.icache.geom.total_size)),
                ways=int(ic.get("ways", self.sim.icache.ways)),
                block_size=int(ic.get("block_size", self.sim.icache.block_size)),
                policy=str(ic.get("policy", self.sim.icache.policy)),
            )

        dc = payload.get("dcache")
        if isinstance(dc, dict):
            self.sim.configure_dcache(
                total_size=int(dc.get("total_size", self.sim.dcache.geom.total_size)),
                ways=int(dc.get("ways", self.sim.dcache.ways)),
                block_size=int(dc.get("block_size", self.sim.dcache.block_size)),
                policy=str(dc.get("policy", self.sim.dcache.policy)),
                write_policy=str(dc.get("write_policy", self.sim.dcache.write_policy)),
            )

        return self.state_payload()

    def build_decode_state(self) -> dict:
        if not self.sim.history:
            return build_decode_data(None, None, None, state="not_started")
        last = self.sim.history[-1]
        if last.get("inst_name") == "trap" or last.get("decoded") is None:
            return build_decode_data(None, None, last.get("pc"), state="trap")
        return build_decode_data(
            last.get("instruction"),
            last.get("decoded"),
            last.get("pc"),
            state="instruction",
        )

    def build_memory_state(self, base_addr: int | None = None, rows: int = 8) -> dict:
        base = (self.mem_base_addr if base_addr is None else base_addr) & 0xFFFFFFF0
        pc = self.sim.proc.read_pc()
        row_list = []
        for r in range(max(1, min(rows, 32))):
            addr = (base + r * 16) & 0xFFFFFFFF
            is_pc_row = (pc & ~0xF) == addr
            row_bytes = []
            ascii_chars = []
            for col in range(16):
                b_addr = (addr + col) & 0xFFFFFFFF
                val = self.sim.mem.peek_byte(b_addr)
                row_bytes.append(
                    {
                        "addr": b_addr,
                        "val": val,
                        "changed": b_addr in self.changed_mem_addrs,
                        "is_pc": is_pc_row and b_addr == pc,
                    }
                )
                ascii_chars.append(chr(val) if 32 <= val < 127 else ".")
            row_list.append(
                {
                    "addr": addr,
                    "is_pc_row": is_pc_row,
                    "bytes": row_bytes,
                    "ascii": "".join(ascii_chars),
                }
            )
        return {"base_addr": base, "rows": row_list}

    def build_cache_state(self, view: str | None = None, page: int | None = None, per_page: int = 8) -> dict:
        active_view = (view or self.cache_view).upper()
        if active_view not in ("D", "I"):
            active_view = "D"
        self.cache_view = active_view
        cache = self.sim.dcache if active_view == "D" else self.sim.icache
        total_lines = cache.num_sets * cache.ways
        total_pages = max(1, (total_lines + per_page - 1) // per_page)
        cur_page = self.cache_page if page is None else max(0, min(page, total_pages - 1))
        self.cache_page = cur_page

        start_idx = cur_page * per_page
        last_acc = cache.last_access
        lines = []
        for i in range(per_page):
            idx = start_idx + i
            if idx >= total_lines:
                break
            set_idx = idx // cache.ways
            way_idx = idx % cache.ways
            line = cache.sets[set_idx][way_idx]
            block_addr = (
                (line.tag << cache.tag_shift) | (set_idx << cache.index_shift)
                if line.valid
                else 0
            )
            words = [
                int.from_bytes(line.data[w * WORD_BYTES : (w + 1) * WORD_BYTES], "little")
                for w in range(cache.words_per_block)
            ]
            is_last = (
                last_acc is not None
                and last_acc.index == set_idx
                and (cache.ways == 1 or last_acc.way == way_idx)
            )
            is_lookup = self.cache_lookup_set == set_idx
            lines.append(
                {
                    "set": set_idx,
                    "way": way_idx,
                    "valid": line.valid,
                    "dirty": line.dirty,
                    "tag": line.tag,
                    "block_addr": block_addr,
                    "words": words,
                    "is_last": is_last,
                    "is_lookup": is_lookup,
                }
            )

        last_access_dict = None
        if last_acc is not None:
            addr_bin = f"{last_acc.address:032b}"
            tb = cache.tag_bits
            ib = cache.index_bits
            ob = cache.offset_bits
            wob = ob - 2
            last_access_dict = {
                "address": last_acc.address,
                "tag": last_acc.tag,
                "index": last_acc.index,
                "word_offset": last_acc.word_offset,
                "byte_offset": last_acc.byte_offset,
                "way": last_acc.way,
                "hit": last_acc.hit,
                "bits": {
                    "tag": addr_bin[:tb],
                    "index": addr_bin[tb : tb + ib] if ib else "",
                    "word_offset": addr_bin[-ob : -2] if wob else "",
                    "byte_offset": addr_bin[-2:],
                },
            }

        def geom_dict(c) -> dict:
            return {
                "total_size": c.geom.total_size,
                "block_size": c.block_size,
                "ways": c.ways,
                "num_sets": c.num_sets,
                "policy": c.policy,
                "write_policy": c.write_policy,
            }

        return {
            "view": active_view,
            "stats": self.sim.cache_stats(),
            "icache_geom": geom_dict(self.sim.icache),
            "dcache_geom": geom_dict(self.sim.dcache),
            "last_access": last_access_dict,
            "lookup_set": self.cache_lookup_set,
            "page": cur_page,
            "total_pages": total_pages,
            "lines": lines,
        }

    def build_pipeline_state(self) -> dict:
        snap = self.sim.pipeline_state()

        def latch_dict(l) -> dict:
            return {
                "bubble": l.bubble,
                "fetch_id": l.fetch_id,
                "pc": l.pc,
                "mnemonic": l.mnemonic,
            }

        bp = snap.branch_prediction
        return {
            "fetch_pc": snap.fetch_pc,
            "latches": {
                "IF/ID": latch_dict(snap.if_id),
                "ID/EX": latch_dict(snap.id_ex),
                "EX/MEM": latch_dict(snap.ex_mem),
                "MEM/WB": latch_dict(snap.mem_wb),
            },
            "drained": snap.drained,
            "draining": snap.draining,
            "mcycle": snap.mcycle,
            "minstret": snap.minstret,
            "stalls": snap.stalls,
            "flushes": snap.flushes,
            "predictor_mode": snap.predictor_mode,
            "branch_prediction": {
                "total": bp.total,
                "predicted_taken": bp.predicted_taken,
                "predicted_not_taken": bp.predicted_not_taken,
                "correct": bp.correct,
                "incorrect": bp.incorrect,
                "accuracy": round(bp.accuracy * 100.0, 2),
            },
            "last_forwarding": list(snap.last_forwarding),
            "last_stall_reason": snap.last_stall_reason,
            "last_flush_reason": snap.last_flush_reason,
            "trace_window": list(snap.trace[-120:]),
            "total_trace_cycles": len(snap.trace),
        }

    def build_multicycle_state(self) -> dict:
        mc = self.sim.multicycle_state()
        mcycle = self.sim.csr.read(0xB00)
        minstret = self.sim.csr.read(0xB02)
        cpi = (mcycle / minstret) if minstret else 0.0
        if mc is not None:
            return {
                "active": True,
                "pc": mc.pc,
                "mnemonic": mc.decoded.get("inst_name", "?"),
                "stages": list(mc.stages),
                "active_idx": max(0, mc.stage_idx - 1),
                "inst_size": mc.inst_size,
                "stall_info": list(mc.stall_info) if mc.stall_info else None,
                "mcycle": mcycle,
                "minstret": minstret,
                "cpi": round(cpi, 3),
            }
        if self.sim.history and self.sim.history[-1].get("mc"):
            last = self.sim.history[-1]
            stages = list(last.get("stages") or [])
            return {
                "active": False,
                "pc": last.get("pc"),
                "mnemonic": last.get("inst_name"),
                "stages": stages,
                "active_idx": len(stages) - 1,
                "inst_size": (last.get("decoded") or {}).get("_inst_size", 4),
                "stall_info": list(last["stall_info"]) if last.get("stall_info") else None,
                "mcycle": mcycle,
                "minstret": minstret,
                "cpi": round(cpi, 3),
            }
        return {
            "active": False,
            "pc": None,
            "mnemonic": None,
            "stages": [],
            "active_idx": -1,
            "inst_size": 4,
            "stall_info": None,
            "mcycle": mcycle,
            "minstret": minstret,
            "cpi": round(cpi, 3),
        }

    def state_payload(self) -> dict:
        csrs_raw = self.sim.csr_snapshot()
        active_pc = assembly_highlight_pc(self.sim, self.mode, self.pc_to_row)
        timer = self.sim.timer
        return {
            "session_id": self.session_id,
            "mode": self.mode,
            "status": self.status,
            "status_tone": self.status_tone,
            "program_ready": self.program_ready,
            "halted": self.sim.proc.halted,
            "waiting_for_input": self.sim.waiting_for_input,
            "can_step_back": self.sim.can_step_back,
            "undo_depth": self.sim.undo_depth,
            "pc": self.sim.proc.read_pc(),
            "cycle": self.sim.proc.cycles,
            "mcycle": csrs_raw.get(0xB00, 0),
            "minstret": csrs_raw.get(0xB02, 0),
            "mtime": timer.mtime if timer is not None else 0,
            "mtimecmp": timer.mtimecmp if timer is not None else 0,
            "config": {
                "example_id": self.example_id,
                "source_language": self.source_language,
                "arch": self.arch,
                "link_mode": self.link_mode,
                "forwarding": self.sim.forwarding,
                "branch_predict": self.sim.branch_predict,
                "icache_miss_stall": self.sim.icache_miss_stall,
                "dcache_miss_stall": self.sim.dcache_miss_stall,
            },
            "disassembly": {
                "rows": self.disasm_rows,
                "active_pc": active_pc,
            },
            "registers": [
                {
                    "idx": i,
                    "abi": ABI_NAME[i],
                    "value": self.sim.proc.registers[i],
                    "changed": i in self.changed_registers,
                }
                for i in range(32)
            ],
            "csrs": [
                {
                    "addr": addr,
                    "name": _CSR_NAMES.get(addr, f"0x{addr:03x}"),
                    "value": val,
                    "changed": addr in self.changed_csrs,
                }
                for addr, val in sorted(csrs_raw.items())
            ],
            "memory": self.build_memory_state(),
            "cache": self.build_cache_state(),
            "decode": self.build_decode_state(),
            "pipeline": self.build_pipeline_state(),
            "multicycle": self.build_multicycle_state(),
            "profile": self.sim.profile_stats(),
            "traps": list(self.sim.csr.trap_log),
            "breakpoints": self.sim.breakpoint_list(),
            "watchpoints": self.sim.watchpoints,
            "last_debug_stop": self.sim.last_debug_stop,
            "terminal": {
                "output": "".join(self.sim.console_buffer),
                "waiting_for_input": self.sim.waiting_for_input,
            },
            "peripherals": self.sim.peripherals_snapshot(),
            "diagnostics": self.diagnostics,
        }


class SessionManager:
    """LRU + TTL bounded session store safe for 512 MB free-tier hosting."""

    def __init__(self, max_sessions: int = 32, ttl_seconds: float = 1800.0) -> None:
        self.max_sessions = max_sessions
        self.ttl_seconds = ttl_seconds
        self.sessions: OrderedDict[str, SimulatorSession] = OrderedDict()

    def prune(self) -> None:
        now = time.monotonic()
        expired = [
            sid
            for sid, sess in self.sessions.items()
            if (now - sess.last_active) > self.ttl_seconds
        ]
        for sid in expired:
            del self.sessions[sid]
        while len(self.sessions) > self.max_sessions:
            self.sessions.popitem(last=False)

    def create(self) -> SimulatorSession:
        self.prune()
        sid = uuid4().hex[:16]
        sess = SimulatorSession(sid)
        self.sessions[sid] = sess
        return sess

    def get(self, sid: str) -> SimulatorSession | None:
        self.prune()
        sess = self.sessions.get(sid)
        if sess is None:
            return None
        sess.touch()
        self.sessions.move_to_end(sid)
        return sess

    def delete(self, sid: str) -> bool:
        return self.sessions.pop(sid, None) is not None


def list_catalog_payload() -> dict:
    """Return curated examples, ISA options, and branch predictors."""
    return {
        "default_example_id": DEFAULT_EXAMPLE_ID,
        "default_linker_script": Path(DEFAULT_LINKER_SCRIPT).read_text(encoding="utf-8"),
        "arch_options": ARCH_OPTIONS,
        "branch_predictors": list(VALID_BRANCH_PREDICTORS),
        "examples": [
            {
                "id": ex.id,
                "label": ex.label,
                "arch": ex.arch,
                "link_mode": ex.link_mode,
            }
            for ex in EXAMPLE_PROGRAMS
        ],
    }


def load_example_source(example_id: str, language: str = "c") -> dict | None:
    ex = EXAMPLE_PROGRAMS_BY_ID.get(example_id)
    if ex is None or language not in ("c", "assembly"):
        return None
    return {
        "id": ex.id,
        "label": ex.label,
        "language": language,
        "arch": ex.arch,
        "link_mode": ex.link_mode,
        "source": ex.path_for(language).read_text(encoding="utf-8"),
    }
