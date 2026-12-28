"""Tests for dynamic branch predictors and structured pipeline forwarding/hazard/flush telemetry."""

import struct
import pytest

from rv32i import Simulator
from rv32i.branch_predictor import VALID_BRANCH_PREDICTORS


def load_words(sim: Simulator, words: list[int], base: int = 0x10000) -> None:
    data = b"".join(struct.pack("<I", w & 0xFFFFFFFF) for w in words)
    sim.mem.reset()
    sim.mem.load_bytes(base, data)
    sim._loaded = True
    sim._entry_point = base
    sim.reset(pc=base)


def run_pipe(sim: Simulator, limit: int = 400) -> None:
    for _ in range(limit):
        sim.step_pipe()
        if sim.proc.halted and sim.pipeline_state().drained:
            break


def make_nested_loop_program() -> list[int]:
    """Outer loop 3x, inner loop 4x -> classic 2-bit vs 1-bit hysteresis benchmark."""
    # x1 = outer = 3, x2 = inner, x3 = sum
    return [
        0x00300093,  # 0x10000: addi x1, x0, 3        (outer = 3)
        0x00000193,  # 0x10004: addi x3, x0, 0        (sum = 0)
        # outer_loop (0x10008):
        0x00400113,  # 0x10008: addi x2, x0, 4        (inner = 4)
        # inner_loop (0x1000c):
        0x00118193,  # 0x1000c: addi x3, x3, 1        (sum++)
        0xFFF10113,  # 0x10010: addi x2, x2, -1       (inner--)
        0xFE011CE3,  # 0x10014: bne x2, x0, -8        (-> 0x1000c)
        0xFFF08093,  # 0x10018: addi x1, x1, -1       (outer--)
        0xFE0098E3,  # 0x1001c: bne x1, x0, -16       (-> 0x1000c - 4 = 0x10008? wait: 0x1001c - 20 = 0x10008)
        0x00100073,  # 0x10020: ebreak
    ]


def encode_b(offset: int, rs2: int, rs1: int, funct3: int) -> int:
    imm = offset & 0x1FFF
    return (
        (((imm >> 12) & 1) << 31)
        | (((imm >> 5) & 0x3F) << 25)
        | (rs2 << 20)
        | (rs1 << 15)
        | (funct3 << 12)
        | (((imm >> 1) & 0xF) << 8)
        | (((imm >> 11) & 1) << 7)
        | 0b1100011
    )


def nested_loop_words() -> list[int]:
    return [
        0x00300093,                       # 0x10000: addi x1, x0, 3
        0x00000193,                       # 0x10004: addi x3, x0, 0
        0x00400113,                       # 0x10008: addi x2, x0, 4
        0x00118193,                       # 0x1000c: addi x3, x3, 1
        0xFFF10113,                       # 0x10010: addi x2, x2, -1
        encode_b(-8, 0, 2, 0b001),        # 0x10014: bne x2, x0, -8  (-> 0x1000c)
        0xFFF08093,                       # 0x10018: addi x1, x1, -1
        encode_b(-20, 0, 1, 0b001),       # 0x1001c: bne x1, x0, -20 (-> 0x10008)
        0x00100073,                       # 0x10020: ebreak
    ]


@pytest.mark.parametrize("mode", VALID_BRANCH_PREDICTORS)
def test_all_branch_predictors_produce_identical_architectural_result(mode: str) -> None:
    sim = Simulator(max_cycles=400, branch_predict=mode)
    load_words(sim, nested_loop_words())
    run_pipe(sim)

    assert sim.proc.halted
    assert sim.proc.registers[3] == 12
    snap = sim.pipeline_state()
    assert snap.predictor_mode == mode
    assert snap.branch_prediction.total == 15  # 3*4 inner + 3 outer


def test_2bit_predictor_beats_1bit_on_nested_loop_edges() -> None:
    sim_1bit = Simulator(max_cycles=400, branch_predict="1bit")
    load_words(sim_1bit, nested_loop_words())
    run_pipe(sim_1bit)

    sim_2bit = Simulator(max_cycles=400, branch_predict="2bit")
    load_words(sim_2bit, nested_loop_words())
    run_pipe(sim_2bit)

    bp1 = sim_1bit.pipeline_state().branch_prediction
    bp2 = sim_2bit.pipeline_state().branch_prediction
    assert bp2.accuracy > bp1.accuracy
    assert bp2.incorrect < bp1.incorrect


def test_btfnt_predicts_backward_loop_branches_taken() -> None:
    sim = Simulator(max_cycles=400, branch_predict="btfnt")
    load_words(sim, nested_loop_words())
    run_pipe(sim)

    bp = sim.pipeline_state().branch_prediction
    assert bp.predicted_taken == bp.total
    assert bp.predicted_not_taken == 0


def test_pipeline_telemetry_records_forwarding_stalls_and_flushes() -> None:
    # Forwarding chain:
    # addi x1, x0, 10 -> EX/MEM->EX fwd into addi x2, x1, 5 -> MEM/WB->EX fwd into add x3, x1, x2
    sim = Simulator(max_cycles=100, forwarding=True, branch_predict="nottaken")
    load_words(
        sim,
        [
            0x00A00093,               # addi x1, x0, 10
            0x00508113,               # addi x2, x1, 5   (EX/MEM -> rs1=x1)
            0x002081B3,               # add  x3, x1, x2  (MEM/WB -> rs1=x1, EX/MEM -> rs2=x2)
            encode_b(8, 0, 0, 0b000), # beq  x0, x0, +8  (mispredict flush!)
            0x00000013,               # nop (flushed)
            0x00100073,               # ebreak
        ],
    )
    run_pipe(sim)

    assert sim.proc.registers[3] == 25
    trace = sim.pipeline_state().trace
    all_fwds = [f for entry in trace for f in entry["forwarding"]]
    assert any(f["src_stage"] == "EX/MEM" and f["reg"] == 1 and f["value"] == 10 for f in all_fwds)
    assert any(f["src_stage"] == "EX/MEM" and f["reg"] == 2 and f["value"] == 15 for f in all_fwds)
    assert any(f["src_stage"] == "MEM/WB" and f["reg"] == 1 and f["value"] == 10 for f in all_fwds)
    assert any(entry["flush_reason"] == "branch_mispredict" for entry in trace)
    assert any(entry["flush_reason"] == "ebreak" for entry in trace)


def test_pipeline_stall_reasons_for_load_use_and_no_forwarding() -> None:
    # Load-use stall with forwarding ON
    sim_fwd = Simulator(max_cycles=100, forwarding=True)
    load_words(
        sim_fwd,
        [
            0x000200B7,  # lui x1, 0x20
            0x0000A103,  # lw  x2, 0(x1)
            0x00110193,  # addi x3, x2, 1 (load-use stall!)
            0x00100073,  # ebreak
        ],
    )
    run_pipe(sim_fwd)
    assert any(e["stall_reason"] == "load_use" for e in sim_fwd.pipeline_state().trace)

    # RAW hazard stall with forwarding OFF
    sim_nofwd = Simulator(max_cycles=100, forwarding=False)
    load_words(
        sim_nofwd,
        [
            0x00500093,  # addi x1, x0, 5
            0x00108113,  # addi x2, x1, 1 (raw_no_fwd!)
            0x00100073,  # ebreak
        ],
    )
    run_pipe(sim_nofwd)
    assert any(e["stall_reason"] == "raw_no_fwd" for e in sim_nofwd.pipeline_state().trace)


def test_step_back_restores_branch_predictor_table_state() -> None:
    sim = Simulator(max_cycles=400, branch_predict="2bit")
    load_words(sim, nested_loop_words())
    for _ in range(18):
        sim.step_pipe()
    saved_pred = sim.predictor.snapshot_state()
    for _ in range(10):
        sim.step_pipe()
    assert sim.predictor.snapshot_state() != saved_pred
    for _ in range(10):
        assert sim.step_back() is True
    assert sim.predictor.snapshot_state() == saved_pred
