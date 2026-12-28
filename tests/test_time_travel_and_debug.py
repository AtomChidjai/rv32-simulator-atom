"""Tests for time-travel reverse stepping and core breakpoints/watchpoints."""

import struct
import pytest

from rv32i import Simulator


def load_words(sim: Simulator, words: list[int], base: int = 0x10000) -> None:
    data = b"".join(struct.pack("<I", w & 0xFFFFFFFF) for w in words)
    sim.mem.reset()
    sim.mem.load_bytes(base, data)
    sim._loaded = True
    sim._entry_point = base
    sim.reset(pc=base)


def snapshot_observable(sim: Simulator) -> dict:
    p = sim.pipeline_state()
    return {
        "pc": sim.proc.pc,
        "regs": tuple(sim.proc.registers),
        "cycles": sim.proc.cycles,
        "halted": sim.proc.halted,
        "csr": sim.csr_snapshot(),
        "mem": sim.memory_snapshot(),
        "icache": sim.icache.get_stats(),
        "dcache": sim.dcache.get_stats(),
        "history_len": len(sim.history),
        "pipe": (p.fetch_pc, p.if_id, p.id_ex, p.ex_mem, p.mem_wb, p.stalls, p.flushes, len(p.trace)),
    }


@pytest.mark.parametrize("mode", ["single", "multi", "pipe"])
def test_step_back_restores_bit_exact_state_across_all_engines(mode: str) -> None:
    sim = Simulator(max_cycles=100)
    # lui x1, 0x20 (0x20000); addi x2, x0, 42; sw x2, 0(x1); lw x3, 0(x1); addi x3, x3, 1; ebreak
    load_words(
        sim,
        [
            0x000200B7,
            0x02A00113,
            0x0020A023,
            0x0000A183,
            0x00118193,
            0x00100073,
        ],
    )
    step_fn = {"single": sim.step, "multi": sim.step_clk, "pipe": sim.step_pipe}[mode]

    states = [snapshot_observable(sim)]
    steps = 5 if mode == "single" else (10 if mode == "pipe" else 14)
    for _ in range(steps):
        step_fn()
        states.append(snapshot_observable(sim))

    assert sim.can_step_back
    assert sim.undo_depth == steps

    # Rewind 4 steps and verify exact match at every step
    for back in range(1, 5):
        assert sim.step_back() is True
        assert snapshot_observable(sim) == states[steps - back]

    # Step forward again and verify bit-exact replay matches original timeline
    for fwd in range(4):
        step_fn()
        assert snapshot_observable(sim) == states[steps - 4 + fwd + 1]

    # Rewind all the way to step 0
    while sim.can_step_back:
        assert sim.step_back() is True
    assert snapshot_observable(sim) == states[0]
    assert sim.step_back() is False


def test_undo_stack_respects_max_undo_steps() -> None:
    sim = Simulator(max_cycles=50, max_undo_steps=3)
    # 10 nops + ebreak
    load_words(sim, [0x00000013] * 10 + [0x00100073])
    for _ in range(7):
        sim.step()
    assert sim.undo_depth == 3
    for _ in range(3):
        assert sim.step_back() is True
    assert sim.step_back() is False


def test_breakpoints_conditional_and_watchpoints() -> None:
    sim = Simulator(max_cycles=100)
    # Loop: addi x5, x5, 1; addi x6, x0, 5; bne x5, x6, -8; sw x5, 0(x1); ebreak
    # Put x1 = 0x20000 first
    load_words(
        sim,
        [
            0x000200B7,  # 0x10000: lui x1, 0x20
            0x00128293,  # 0x10004: addi x5, x5, 1
            0x00500313,  # 0x10008: addi x6, x0, 5
            0xFE629CE3,  # 0x1000c: bne x5, x6, -8 (to 0x10004)
            0x0050A023,  # 0x10010: sw x5, 0(x1)
            0x00100073,  # 0x10014: ebreak
        ],
    )

    # Conditional breakpoint at 0x10008 when x5 == 3
    sim.add_breakpoint(0x10008, condition="x5 == 3")
    assert 0x10008 in sim.breakpoints
    hit = None
    for _ in range(30):
        hit = sim.check_breakpoint(sim.proc.pc)
        if hit is not None:
            break
        sim.step()
    assert hit is not None
    assert hit["reason"] == "breakpoint"
    assert sim.proc.registers[5] == 3

    # Remove breakpoint, add memory watchpoint at 0x20000 and register watchpoint on x5
    sim.remove_breakpoint(0x10008)
    assert 0x10008 not in sim.breakpoints
    sim.add_watchpoint("memory", 0x20000, size=4)
    assert len(sim.watchpoints) == 1

    mem_hit = None
    for _ in range(30):
        sim.step()
        if sim.last_debug_stop and sim.last_debug_stop["reason"] == "watchpoint":
            mem_hit = sim.last_debug_stop
            break
    assert mem_hit is not None
    assert mem_hit["kind"] == "memory"
    assert mem_hit["target"] == 0x20000
    assert mem_hit["new_value"] == 5

    sim.clear_debug()
    assert sim.breakpoints == set()
    assert sim.watchpoints == []
