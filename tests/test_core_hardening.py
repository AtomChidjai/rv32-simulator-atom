"""Core simulator hardening regression suite (Slice 1 red gate -> Slice 2 fixes)."""

import struct
import pytest

from rv32i import Simulator
from rv32i.decoder import Decoder
from rv32i.memory import CHUNK_SIZE, Memory


def load_words(sim: Simulator, words: list[int], base: int = 0x10000) -> None:
    """Load raw 32-bit instructions directly into simulator memory and reset PC."""
    data = b"".join(struct.pack("<I", w & 0xFFFFFFFF) for w in words)
    sim.mem.reset()
    sim.mem.load_bytes(base, data)
    sim._loaded = True
    sim._entry_point = base
    sim.reset(pc=base)


def load_halfwords(sim: Simulator, halfwords: list[int], base: int = 0x10000) -> None:
    """Load raw 16-bit RV32C instructions directly into simulator memory."""
    data = b"".join(struct.pack("<H", h & 0xFFFF) for h in halfwords)
    sim.mem.reset()
    sim.mem.load_bytes(base, data)
    sim._loaded = True
    sim._entry_point = base
    sim.reset(pc=base)


def run_mode(sim: Simulator, mode: str, limit: int = 80) -> None:
    if mode == "single":
        for _ in range(limit):
            if sim.proc.halted:
                break
            sim.step()
    elif mode == "multi":
        for _ in range(limit):
            if sim.proc.halted:
                break
            sim.step_clk()
    elif mode == "pipe":
        for _ in range(limit):
            sim.step_pipe()
            if sim.proc.halted and sim.pipeline_state().drained:
                break
    else:
        raise ValueError(mode)


@pytest.mark.parametrize("mode", ["single", "multi", "pipe"])
def test_fence_and_fence_i_execute_as_nop_without_trapping(mode: str) -> None:
    sim = Simulator(max_cycles=100)
    # fence (0x0FF0000F), fence.i (0x0000100F), addi x5, x0, 7, ebreak
    load_words(sim, [0x0FF0000F, 0x0000100F, 0x00700293, 0x00100073])
    run_mode(sim, mode)

    assert sim.proc.halted
    assert sim.proc.registers[5] == 7
    assert sim.csr.trap_log == []


def test_memory_write_across_chunk_boundary_preserves_chunk_size() -> None:
    mem = Memory()
    # Write a 4-byte sequence starting at 0xFFFF (spans chunk 0 and chunk 1)
    # using an unaligned 3-byte/4-byte write_bytes or halfword crossing?
    # Note: Memory.write checks alignment for size; size=3 or custom write_bytes
    # with address=0xFFFF % 3 == 0 (0xFFFF == 65535 == 3 * 21845) passes alignment!
    addr = 0x0000FFFF
    mem.write_bytes(addr, 0x332211, 3)

    snap = mem.snapshot_chunks()
    assert all(len(chunk) == CHUNK_SIZE for chunk in snap.values())
    assert mem.read_byte(0x0000FFFF) == 0x11
    assert mem.read_byte(0x00010000) == 0x22
    assert mem.read_byte(0x00010001) == 0x33

    mem2 = Memory()
    mem2.restore_chunks(snap)
    assert mem2.read_byte(0x00010001) == 0x33


def test_mmio_accesses_do_not_pollute_dcache_stats() -> None:
    sim = Simulator(max_cycles=50)
    # Register default devices via a minimal load_bytes + device registration
    from rv32i.devices import register_default_devices

    register_default_devices(sim.mem, sim.csr)
    sim.dcache.flush()

    sim.dcache.write_word(0x10000000, ord("A"))
    _ = sim.dcache.read_word(0x10000010)

    assert sim.dcache.total_accesses == 0
    assert sim.dcache.total_misses == 0


@pytest.mark.parametrize(
    "halfword",
    [
        0x108A,  # c.slli x1, 32 (shamt[5]=1 is reserved in RV32C)
        0x9005,  # c.srli x8, 32 (shamt[5]=1 is reserved in RV32C)
        0x9405,  # c.srai x8, 32 (shamt[5]=1 is reserved in RV32C)
    ],
)
def test_rv32c_reserved_shamt5_encodings_trap_as_illegal(halfword: int) -> None:
    dec = Decoder()
    decoded = dec.decode_compressed(halfword)
    assert decoded["inst_name"] in ("reserved", "unknown")

    sim = Simulator(max_cycles=20)
    load_halfwords(sim, [halfword, 0x9002])  # reserved + c.ebreak
    sim.step()
    assert len(sim.csr.trap_log) == 1
    assert sim.csr.trap_log[0]["cause"] == 2


def test_op_i_imm_decode_omits_spurious_csr_fields() -> None:
    decoded = Decoder().decoding(0x00100093)  # addi x1, x0, 1
    assert decoded["inst_name"] == "addi"
    assert "csr_addr" not in decoded
    assert "uimm" not in decoded


def test_mret_preserves_mpp_for_m_mode_only_core() -> None:
    sim = Simulator(max_cycles=20)
    sim.csr.write(0x300, 0x1880)  # MPP=3, MPIE=1
    sim.csr.write(0x341, 0x10004)  # mepc
    # mret (0x30200073), ebreak (0x00100073)
    load_words(sim, [0x30200073, 0x00100073])
    sim.csr.write(0x300, 0x1880)
    sim.csr.write(0x341, 0x10004)
    sim.step()
    assert ((sim.csr.read(0x300) >> 11) & 0x3) == 3


def test_step_clk_records_mem_trap_in_history() -> None:
    sim = Simulator(max_cycles=30)
    # addi x5, x0, 1; lw x6, 0(x5) -> misaligned load at 0x00000001
    load_words(sim, [0x00100293, 0x0002A303, 0x00100073])
    for _ in range(15):
        sim.step_clk()
        if sim.csr.trap_log:
            break
    assert len(sim.csr.trap_log) == 1
    assert any(h.get("inst_name") == "trap" for h in sim.history)


def test_step_clk_burn_stall_respects_max_cycles() -> None:
    sim = Simulator(max_cycles=3, icache_miss_stall=10)
    load_words(sim, [0x00100293, 0x00100073])
    sim.step_clk()
    assert sim.proc.cycles <= 3
    assert sim.csr.read(0xB00) <= 3
