"""Time-travel reverse-execution checkpoints and breakpoint/watchpoint debug controller."""

from collections import deque
from copy import deepcopy
from dataclasses import dataclass
import re

from .cpu import REG_ALIAS

_COND_RE = re.compile(
    r"^\s*(?P<lhs>x\d{1,2}|[a-z][a-z0-9]*)\s*"
    r"(?P<op>==|!=|<=|>=|<|>)\s*"
    r"(?P<rhs>-?(?:0x[0-9a-fA-F]+|\d+))\s*$"
)

_OPS = {
    "==": lambda a, b: a == b,
    "!=": lambda a, b: a != b,
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
}


def evaluate_condition(expr: str, sim) -> bool:
    """Safely evaluate a simple breakpoint condition without eval().

    Supports ``x0..x31``, ABI aliases (``a0``, ``sp``, ``t0``...), ``pc``, and ``cycle``
    compared with ``==, !=, <, <=, >, >=`` against decimal or hex literals.
    """
    match = _COND_RE.match(expr)
    if not match:
        raise ValueError(f"unsupported breakpoint condition: {expr!r}")
    lhs_name = match.group("lhs").lower()
    op = match.group("op")
    rhs = int(match.group("rhs"), 0) & 0xFFFFFFFF

    if lhs_name == "pc":
        lhs = sim.proc.read_pc()
    elif lhs_name == "cycle":
        lhs = sim.proc.cycles
    elif lhs_name in REG_ALIAS:
        lhs = sim.proc.read_register(REG_ALIAS[lhs_name])
    elif lhs_name.startswith("x") and lhs_name[1:].isdigit():
        idx = int(lhs_name[1:])
        lhs = sim.proc.read_register(idx)
    else:
        raise ValueError(f"unknown condition operand: {lhs_name!r}")
    return _OPS[op](lhs, rhs)


@dataclass
class MachineCheckpoint:
    """Bit-exact snapshot of simulator state captured before one step."""

    pc: int
    registers: tuple[int, ...]
    cycles: int
    halted: bool
    csr_values: dict[int, int]
    trap_log_len: int
    timer_state: tuple[int, int] | None
    mem_write_gen: int
    mem_chunks: dict[int, bytes]
    icache_state: dict
    dcache_state: dict
    history_len: int
    pipe_trace_len: int
    console_len: int
    waiting_for_input: bool
    mem_waiting_for_input: bool
    mc_state: object
    pipe_state: dict


class UndoStack:
    """Bounded reverse-execution checkpoint stack with copy-on-write memory sharing."""

    def __init__(self, max_steps: int = 512) -> None:
        self.max_steps = max(1, int(max_steps))
        self._stack: deque[MachineCheckpoint] = deque(maxlen=self.max_steps)

    def clear(self) -> None:
        self._stack.clear()

    def __len__(self) -> int:
        return len(self._stack)

    @property
    def can_step_back(self) -> bool:
        return len(self._stack) > 0

    def capture(self, sim) -> MachineCheckpoint:
        mem_gen = sim.mem._write_gen
        if self._stack and self._stack[-1].mem_write_gen == mem_gen:
            mem_chunks = self._stack[-1].mem_chunks
        else:
            mem_chunks = sim.mem.snapshot_chunks()

        timer_state = (sim.timer.mtime, sim.timer.mtimecmp) if sim.timer is not None else None
        pipe_state = {
            "if_id": sim.copy_latch(sim.if_id),
            "id_ex": sim.copy_latch(sim.id_ex),
            "ex_mem": sim.copy_latch(sim.ex_mem),
            "mem_wb": sim.copy_latch(sim.mem_wb),
            "pipe_stalls": sim.pipe_stalls,
            "pipe_flushes": sim.pipe_flushes,
            "pipe_branches": sim.pipe_branches,
            "pipe_predicted_taken": sim.pipe_predicted_taken,
            "pipe_predicted_not_taken": sim.pipe_predicted_not_taken,
            "pipe_predictions_correct": sim.pipe_predictions_correct,
            "pipe_predictions_incorrect": sim.pipe_predictions_incorrect,
            "_pipe_active": sim._pipe_active,
            "_pipe_mem_stalled": sim._pipe_mem_stalled,
            "_pipe_icache_stall_remaining": sim._pipe_icache_stall_remaining,
            "_pipe_icache_stall_total": sim._pipe_icache_stall_total,
            "_pipe_icache_pending": (
                sim.copy_latch(sim._pipe_icache_pending)
                if sim._pipe_icache_pending is not None
                else None
            ),
            "_pipe_dcache_stall_remaining": sim._pipe_dcache_stall_remaining,
            "_pipe_dcache_stall_total": sim._pipe_dcache_stall_total,
            "_pipe_dcache_pending": (
                sim.copy_latch(sim._pipe_dcache_pending)
                if sim._pipe_dcache_pending is not None
                else None
            ),
            "_pipe_next_fetch_id": sim._pipe_next_fetch_id,
            "_pipe_fetch_trap": sim._pipe_fetch_trap,
            "_pipe_fetch_trap_pc": sim._pipe_fetch_trap_pc,
            "predictor_state": sim.predictor.snapshot_state(),
            "peripherals_state": (
                sim.peripherals.snapshot_state() if sim.peripherals is not None else None
            ),
        }
        return MachineCheckpoint(
            pc=sim.proc.pc,
            registers=tuple(sim.proc.registers),
            cycles=sim.proc.cycles,
            halted=sim.proc.halted,
            csr_values=sim.csr.snapshot(),
            trap_log_len=len(sim.csr.trap_log),
            timer_state=timer_state,
            mem_write_gen=mem_gen,
            mem_chunks=mem_chunks,
            icache_state=sim.icache.snapshot_state(),
            dcache_state=sim.dcache.snapshot_state(),
            history_len=len(sim.history),
            pipe_trace_len=len(sim.pipe_trace),
            console_len=len(sim.console_buffer),
            waiting_for_input=sim._waiting_for_input,
            mem_waiting_for_input=sim.mem.waiting_for_input,
            mc_state=deepcopy(sim._mc),
            pipe_state=pipe_state,
        )

    def push(self, checkpoint: MachineCheckpoint) -> None:
        self._stack.append(checkpoint)

    def restore_last(self, sim) -> bool:
        if not self._stack:
            return False
        cp = self._stack.pop()
        sim.proc.pc = cp.pc
        sim.proc.registers = list(cp.registers)
        sim.proc.cycles = cp.cycles
        sim.proc.halted = cp.halted
        sim.csr._csr = dict(cp.csr_values)
        del sim.csr.trap_log[cp.trap_log_len :]
        if sim.timer is not None and cp.timer_state is not None:
            sim.timer.mtime, sim.timer.mtimecmp = cp.timer_state
        if sim.mem._write_gen != cp.mem_write_gen:
            sim.mem.restore_chunks(cp.mem_chunks)
            sim.mem._write_gen = cp.mem_write_gen
        sim.icache.restore_state(cp.icache_state)
        sim.dcache.restore_state(cp.dcache_state)
        del sim.history[cp.history_len :]
        del sim.pipe_trace[cp.pipe_trace_len :]
        del sim.console_buffer[cp.console_len :]
        sim._waiting_for_input = cp.waiting_for_input
        if cp.mem_waiting_for_input:
            sim.mem.wait_for_input()
        else:
            sim.mem.resume_input()
        sim._mc = deepcopy(cp.mc_state)
        for key, val in cp.pipe_state.items():
            if key == "predictor_state":
                sim.predictor.restore_state(val)
            elif key == "peripherals_state":
                if sim.peripherals is not None and val is not None:
                    sim.peripherals.restore_state(val)
            else:
                setattr(sim, key, val)
        return True


class DebugController:
    """Manages PC breakpoints (optional conditions) and register/memory watchpoints."""

    def __init__(self) -> None:
        self._breakpoints: dict[int, str | None] = {}
        self._reg_watchpoints: set[int] = set()
        self._mem_watchpoints: dict[int, int] = {}  # addr -> size
        self.last_stop: dict | None = None

    @property
    def breakpoints(self) -> set[int]:
        return set(self._breakpoints.keys())

    def breakpoint_list(self) -> list[dict]:
        return [
            {"addr": addr, "condition": cond}
            for addr, cond in sorted(self._breakpoints.items())
        ]

    def add_breakpoint(self, addr: int, condition: str | None = None) -> None:
        addr &= 0xFFFFFFFF
        if condition is not None:
            condition = condition.strip() or None
            if condition is not None and not _COND_RE.match(condition):
                raise ValueError(f"unsupported breakpoint condition: {condition!r}")
        self._breakpoints[addr] = condition

    def remove_breakpoint(self, addr: int) -> bool:
        return self._breakpoints.pop(addr & 0xFFFFFFFF, False) is not False

    def toggle_breakpoint(self, addr: int) -> bool:
        addr &= 0xFFFFFFFF
        if addr in self._breakpoints:
            del self._breakpoints[addr]
            return False
        self._breakpoints[addr] = None
        return True

    def add_watchpoint(self, kind: str, target: int, size: int = 4) -> dict:
        if kind == "register":
            if not 0 <= target < 32:
                raise ValueError(f"register watchpoint must be 0..31, got {target}")
            self._reg_watchpoints.add(target)
            return {"kind": "register", "target": target, "size": 4}
        if kind == "memory":
            addr = target & 0xFFFFFFFF
            sz = max(1, min(int(size), 64))
            self._mem_watchpoints[addr] = sz
            return {"kind": "memory", "target": addr, "size": sz}
        raise ValueError(f"unknown watchpoint kind: {kind!r}")

    def remove_watchpoint(self, kind: str, target: int) -> bool:
        if kind == "register":
            if target in self._reg_watchpoints:
                self._reg_watchpoints.remove(target)
                return True
            return False
        if kind == "memory":
            return self._mem_watchpoints.pop(target & 0xFFFFFFFF, None) is not None
        return False

    @property
    def watchpoints(self) -> list[dict]:
        items = [
            {"kind": "register", "target": r, "size": 4}
            for r in sorted(self._reg_watchpoints)
        ]
        items.extend(
            {"kind": "memory", "target": addr, "size": size}
            for addr, size in sorted(self._mem_watchpoints.items())
        )
        return items

    def clear(self) -> None:
        self._breakpoints.clear()
        self._reg_watchpoints.clear()
        self._mem_watchpoints.clear()
        self.last_stop = None

    def check_breakpoint(self, pc: int, sim) -> dict | None:
        addr = pc & 0xFFFFFFFF
        if addr not in self._breakpoints:
            return None
        cond = self._breakpoints[addr]
        if cond is not None and not evaluate_condition(cond, sim):
            return None
        stop = {"reason": "breakpoint", "pc": addr, "condition": cond}
        self.last_stop = stop
        return stop

    def snapshot_watched(self, sim) -> tuple[dict[int, int], dict[int, bytes]] | None:
        if not self._reg_watchpoints and not self._mem_watchpoints:
            return None
        regs = {r: sim.proc.registers[r] for r in self._reg_watchpoints}
        mems = {
            addr: bytes(sim.mem.peek_byte((addr + i) & 0xFFFFFFFF) for i in range(size))
            for addr, size in self._mem_watchpoints.items()
        }
        return regs, mems

    def check_watchpoints(self, before, sim) -> dict | None:
        if before is None:
            return None
        regs_before, mems_before = before
        for r, old_val in regs_before.items():
            new_val = sim.proc.registers[r]
            if new_val != old_val:
                stop = {
                    "reason": "watchpoint",
                    "kind": "register",
                    "target": r,
                    "old_value": old_val,
                    "new_value": new_val,
                }
                self.last_stop = stop
                return stop
        for addr, old_bytes in mems_before.items():
            size = len(old_bytes)
            new_bytes = bytes(sim.mem.peek_byte((addr + i) & 0xFFFFFFFF) for i in range(size))
            if new_bytes != old_bytes:
                stop = {
                    "reason": "watchpoint",
                    "kind": "memory",
                    "target": addr,
                    "size": size,
                    "old_value": int.from_bytes(old_bytes, "little"),
                    "new_value": int.from_bytes(new_bytes, "little"),
                }
                self.last_stop = stop
                return stop
        return None
