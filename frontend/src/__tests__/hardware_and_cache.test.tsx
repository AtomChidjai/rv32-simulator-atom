import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HardwareDrawer } from "@/components/HardwareDrawer";
import { ProfilerPanel } from "@/components/ProfilerPanel";

describe("profiler and virtual hardware drawer", () => {
  it("renders CPI breakdown, instruction mix, and hotspots", () => {
    render(
      <ProfilerPanel
        profile={{
          total_retired: 20,
          compressed_count: 4,
          compressed_pct: 20,
          instruction_mix: { alu: 10, load: 4, store: 3, branch: 3, jump: 0, mul_div: 0, csr_system: 0 },
          cpi_breakdown: {
            mcycle: 28,
            minstret: 20,
            cpi: 1.4,
            ipc: 0.71,
            ideal_cycles: 20,
            load_use_stalls: 2,
            raw_stalls: 0,
            csr_stalls: 0,
            icache_stalls: 1,
            dcache_stalls: 1,
            input_stalls: 0,
            total_stalls: 4,
            total_flushes: 4,
            flush_causes: { branch_mispredict: 4 },
          },
          cache_amat: { icache_amat: 1.1, dcache_amat: 1.2 },
          hotspots: [{ pc: 0x10008, symbol: "loop", mnemonic: "addi", count: 12 }],
        }}
      />
    );
    expect(screen.getByText("CPI 1.40")).toBeInTheDocument();
    expect(screen.getByText("loop")).toBeInTheDocument();
  });

  it("renders LED bar, toggles switches, and triggers interrupts in HardwareDrawer", () => {
    const onSwitches = vi.fn();
    const onIrq = vi.fn();
    render(
      <HardwareDrawer
        open={true}
        initialTab="peripherals"
        theme="dark"
        terminalOutput="Hello from RISC-V!"
        waitingForInput={false}
        peripherals={{
          led_bar: 0xa5,
          switches: 0x01,
          matrix_dim: 16,
          matrix_rgb565: Array(256).fill(0),
          matrix_hex: Array(256).fill("#000000"),
        }}
        traps={[]}
        onClose={vi.fn()}
        onSendInput={vi.fn()}
        onSetSwitches={onSwitches}
        onTriggerInterrupt={onIrq}
      />
    );

    expect(screen.getByTestId("led-bar")).toBeInTheDocument();
    expect(screen.getByTestId("led-matrix").children).toHaveLength(256);
    fireEvent.click(screen.getByLabelText("Toggle switch 1"));
    expect(onSwitches).toHaveBeenCalledWith(0x03);

    fireEvent.click(screen.getByRole("tab", { name: /Trap log/i }));
    fireEvent.click(screen.getByText("External IRQ"));
    expect(onIrq).toHaveBeenCalledWith("external");
  });
});
