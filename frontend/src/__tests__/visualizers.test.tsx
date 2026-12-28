import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DatapathDiagram } from "@/components/DatapathDiagram";
import { DecodeBitfield } from "@/components/DecodeBitfield";
import { MultiCycleTrack } from "@/components/MultiCycleTrack";
import { PipelineGantt } from "@/components/PipelineGantt";
import type { DecodeState, PipelineState } from "@/lib/types";

describe("interactive visualizers", () => {
  it("renders pure-SVG 32-bit and 16-bit RV32C instruction bitfields", () => {
    const rType: DecodeState = {
      state: "instruction",
      mnemonic: "ADD",
      family: "R-Type",
      pc: 0x10000,
      raw: 0x003100b3,
      width_bits: 32,
      compressed: false,
      invalid: false,
      assembly: "add ra, sp, gp",
      meaning: "ra (x1) <- sp (x2) + gp (x3)",
      fields: [
        { lsb: 25, msb: 31, bits: 7, value: "0000000", label: "funct7", role: "control" },
        { lsb: 20, msb: 24, bits: 5, value: "00011", label: "rs2 x3/gp", role: "register" },
        { lsb: 15, msb: 19, bits: 5, value: "00010", label: "rs1 x2/sp", role: "register" },
        { lsb: 12, msb: 14, bits: 3, value: "000", label: "funct3", role: "control" },
        { lsb: 7, msb: 11, bits: 5, value: "00001", label: "rd x1/ra", role: "register" },
        { lsb: 0, msb: 6, bits: 7, value: "0110011", label: "opcode", role: "opcode" },
      ],
    };

    const { rerender } = render(<DecodeBitfield decode={rType} />);
    expect(screen.getByTestId("decode-bitfield-svg")).toBeInTheDocument();
    expect(screen.getAllByTestId("bitfield-segment")).toHaveLength(6);
    expect(screen.getByText("add ra, sp, gp")).toBeInTheDocument();

    const rv32c: DecodeState = {
      state: "instruction",
      mnemonic: "C.ADDI",
      family: "C-Type",
      pc: 0x10004,
      raw: 0x0411,
      width_bits: 16,
      compressed: true,
      invalid: false,
      assembly: "c.addi s0, 4",
      expanded: "addi s0, s0, 4",
      meaning: "s0 (x8) <- s0 (x8) + 4",
      fields: [
        { lsb: 13, msb: 15, bits: 3, value: "000", label: "funct3", role: "control" },
        { lsb: 12, msb: 12, bits: 1, value: "0", label: "imm[5]", role: "immediate" },
        { lsb: 7, msb: 11, bits: 5, value: "01000", label: "rd/rs1 s0", role: "register" },
        { lsb: 2, msb: 6, bits: 5, value: "00100", label: "imm[4:0]", role: "immediate" },
        { lsb: 0, msb: 1, bits: 2, value: "01", label: "quadrant", role: "opcode" },
      ],
    };

    rerender(<DecodeBitfield decode={rv32c} />);
    expect(screen.getAllByTestId("bitfield-segment")).toHaveLength(5);
    expect(screen.getByText(/Expands to: addi s0, s0, 4/)).toBeInTheDocument();
  });

  it("renders 5-stage SVG datapath with forwarding arcs, stall/flush badges, and predictor selector", () => {
    const onFwd = vi.fn();
    const onPred = vi.fn();
    const pipe: PipelineState = {
      fetch_pc: 0x10008,
      latches: {
        "IF/ID": { bubble: false, fetch_id: 2, pc: 0x10008, mnemonic: "add" },
        "ID/EX": { bubble: false, fetch_id: 1, pc: 0x10004, mnemonic: "addi" },
        "EX/MEM": { bubble: false, fetch_id: 0, pc: 0x10000, mnemonic: "addi" },
        "MEM/WB": { bubble: true, fetch_id: null, pc: 0, mnemonic: null },
      },
      drained: false,
      draining: false,
      mcycle: 5,
      minstret: 2,
      stalls: 1,
      flushes: 1,
      predictor_mode: "2bit",
      branch_prediction: {
        total: 4,
        predicted_taken: 3,
        predicted_not_taken: 1,
        correct: 3,
        incorrect: 1,
        accuracy: 75.0,
      },
      last_forwarding: [
        { src_stage: "EX/MEM", dst_operand: "rs1", reg: 5, value: 10, producer_fetch_id: 0 },
      ],
      last_stall_reason: "load_use",
      last_flush_reason: "branch_mispredict",
      trace_window: [],
      total_trace_cycles: 5,
    };

    render(
      <DatapathDiagram
        pipeline={pipe}
        forwardingEnabled={true}
        predictors={["nottaken", "taken", "btfnt", "1bit", "2bit", "btb"]}
        onChangeForwarding={onFwd}
        onChangePredictor={onPred}
      />
    );

    expect(screen.getByTestId("fwd-arc-exmem")).toBeInTheDocument();
    expect(screen.getByTestId("fwd-badge")).toHaveTextContent("EX/MEM→EX.rs1");
    expect(screen.getByTestId("stall-badge")).toHaveTextContent("load_use");
    expect(screen.getByTestId("flush-badge")).toHaveTextContent("branch_mispredict");

    fireEvent.click(screen.getByLabelText("Inspect EX/MEM latch"));
    expect(screen.getByTestId("latch-inspector")).toHaveTextContent("addi");

    fireEvent.change(screen.getByTestId("pipeline-predictor"), { target: { value: "btb" } });
    expect(onPred).toHaveBeenCalledWith("btb");
  });

  it("renders multi-cycle stage track with STALL badge and pipeline Gantt", () => {
    render(
      <MultiCycleTrack
        mc={{
          active: true,
          pc: 0x10000,
          mnemonic: "lw",
          stages: ["IF", "ID", "EX", "MEM", "WB"],
          active_idx: 3,
          inst_size: 4,
          stall_info: ["MEM", 4],
          mcycle: 10,
          minstret: 2,
          cpi: 5.0,
        }}
      />
    );
    expect(screen.getByText("STALL(4)")).toBeInTheDocument();

    render(
      <PipelineGantt
        totalCycles={2}
        trace={[
          {
            cycle: 1,
            slots: {
              "IF/ID": { fetch_id: 0, pc: 0x10000, mnemonic: "addi" },
              "ID/EX": null,
              "EX/MEM": null,
              "MEM/WB": null,
            },
            stall: false,
            hazard_stall_stage: null,
            cache_stall: null,
            flush: false,
            retired: null,
            forwarding: [],
            stall_reason: null,
            flush_reason: null,
          },
        ]}
      />
    );
    expect(screen.getByTestId("pipeline-gantt")).toHaveTextContent("C1*");
  });
});
