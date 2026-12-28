"""Execution profiling: instruction mix, CPI breakdown, AMAT, and PC/symbol hotspots."""

from collections import Counter

_MUL_DIV_NAMES = frozenset({"mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"})
_LOAD_NAMES = frozenset({"lb", "lh", "lw", "lbu", "lhu"})
_STORE_NAMES = frozenset({"sb", "sh", "sw"})
_BRANCH_NAMES = frozenset({"beq", "bne", "blt", "bge", "bltu", "bgeu"})
_JUMP_NAMES = frozenset({"jal", "jalr"})
_CSR_SYS_NAMES = frozenset(
    {"csrrw", "csrrs", "csrrc", "csrrwi", "csrrsi", "csrrci", "ecall", "ebreak", "mret", "fence", "fence.i"}
)


def classify_instruction(decoded: dict | None) -> str:
    if not decoded:
        return "other"
    name = decoded.get("inst_name", "")
    if name in _MUL_DIV_NAMES:
        return "mul_div"
    if name in _LOAD_NAMES:
        return "load"
    if name in _STORE_NAMES:
        return "store"
    if name in _BRANCH_NAMES:
        return "branch"
    if name in _JUMP_NAMES:
        return "jump"
    if name in _CSR_SYS_NAMES:
        return "csr_system"
    return "alu"


def resolve_symbol_for_pc(pc: int, sorted_symbols: list[tuple[int, str]]) -> str | None:
    if not sorted_symbols:
        return None
    best: str | None = None
    for addr, name in sorted_symbols:
        if addr <= pc:
            best = name
        else:
            break
    return best


def compute_profile_stats(sim) -> dict:
    """Compute live instruction mix, CPI breakdown, cache AMAT, and top hotspots."""
    mix_counts: dict[str, int] = {
        "alu": 0,
        "load": 0,
        "store": 0,
        "branch": 0,
        "jump": 0,
        "mul_div": 0,
        "csr_system": 0,
    }
    compressed_count = 0
    total_retired = 0
    pc_counts: Counter[int] = Counter()
    pc_mnemonics: dict[int, str] = {}

    for entry in sim.history:
        decoded = entry.get("decoded")
        if not decoded:
            continue
        total_retired += 1
        cat = classify_instruction(decoded)
        if cat in mix_counts:
            mix_counts[cat] += 1
        if decoded.get("_inst_size") == 2:
            compressed_count += 1
        pc = entry.get("pc", 0)
        pc_counts[pc] += 1
        if pc not in pc_mnemonics:
            pc_mnemonics[pc] = str(entry.get("inst_name", "?"))

    mcycle = sim.csr.read(0xB00)
    minstret = sim.csr.read(0xB02)
    cpi = (mcycle / minstret) if minstret else 0.0
    ipc = (minstret / mcycle) if mcycle else 0.0

    stall_counts: Counter[str] = Counter()
    flush_counts: Counter[str] = Counter()
    for entry in sim.pipe_trace:
        sr = entry.get("stall_reason")
        if sr:
            stall_counts[sr] += 1
        fr = entry.get("flush_reason")
        if fr:
            flush_counts[fr] += 1

    sorted_symbols = sorted(sim.addr_to_symbol.items())
    hotspots = [
        {
            "pc": pc,
            "symbol": resolve_symbol_for_pc(pc, sorted_symbols),
            "mnemonic": pc_mnemonics.get(pc, "?"),
            "count": count,
        }
        for pc, count in pc_counts.most_common(12)
    ]

    return {
        "total_retired": total_retired,
        "compressed_count": compressed_count,
        "compressed_pct": (compressed_count / total_retired * 100.0) if total_retired else 0.0,
        "instruction_mix": mix_counts,
        "cpi_breakdown": {
            "mcycle": mcycle,
            "minstret": minstret,
            "cpi": round(cpi, 4),
            "ipc": round(ipc, 4),
            "ideal_cycles": minstret,
            "load_use_stalls": stall_counts["load_use"],
            "raw_stalls": stall_counts["raw_no_fwd"],
            "csr_stalls": stall_counts["csr_hazard"],
            "icache_stalls": stall_counts["icache_miss"],
            "dcache_stalls": stall_counts["dcache_miss"],
            "input_stalls": stall_counts["input_wait"],
            "total_stalls": sim.pipe_stalls,
            "total_flushes": sim.pipe_flushes,
            "flush_causes": dict(flush_counts),
        },
        "cache_amat": {
            "icache_amat": round(sim.icache.amat(sim.icache_miss_stall), 4),
            "dcache_amat": round(sim.dcache.amat(sim.dcache_miss_stall), 4),
        },
        "hotspots": hotspots,
    }
