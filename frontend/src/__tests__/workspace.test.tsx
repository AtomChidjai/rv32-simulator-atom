import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DisassemblyPanel } from "@/components/DisassemblyPanel";
import { RegistersPanel } from "@/components/RegistersPanel";

describe("core workspace panels", () => {
  it("renders disassembly rows and toggles breakpoints on click", () => {
    const onToggle = vi.fn();
    render(
      <DisassemblyPanel
        rows={[
          { kind: "symbol", addr: 0x10000, label: "_start", mnemonic: null, operands: null, source_line: null },
          { kind: "inst", addr: 0x10000, label: null, mnemonic: "addi", operands: "t0, zero, 42", source_line: 3 },
          { kind: "inst", addr: 0x10004, label: null, mnemonic: "ebreak", operands: "", source_line: 4 },
        ]}
        activePc={0x10000}
        breakpoints={[{ addr: 0x10004, condition: null }]}
        onToggleBreakpoint={onToggle}
      />
    );

    expect(screen.getByText("_start")).toBeInTheDocument();
    expect(screen.getByText("addi")).toBeInTheDocument();
    const lines = screen.getAllByTestId("asm-line");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(lines[0]);
    expect(onToggle).toHaveBeenCalledWith(0x10000);
  });

  it("renders GP and CSR register tabs with watchpoint toggles", () => {
    const onWatch = vi.fn();
    render(
      <RegistersPanel
        registers={[
          { idx: 0, abi: "zero", value: 0, changed: false },
          { idx: 5, abi: "t0", value: 42, changed: true },
        ]}
        csrs={[{ addr: 0xb00, name: "mcycle", value: 7, changed: true }]}
        watchpoints={[{ kind: "register", target: 5, size: 4 }]}
        onToggleRegisterWatch={onWatch}
      />
    );

    expect(screen.getByText("0x0000002a")).toBeInTheDocument();
    const watchBtn = screen.getByLabelText("Toggle watchpoint on x5 t0");
    expect(watchBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(watchBtn);
    expect(onWatch).toHaveBeenCalledWith(5, false);

    fireEvent.click(screen.getByRole("tab", { name: "CSR" }));
    expect(screen.getByText("mcycle")).toBeInTheDocument();
    expect(screen.getByText("0x00000007")).toBeInTheDocument();
  });
});
