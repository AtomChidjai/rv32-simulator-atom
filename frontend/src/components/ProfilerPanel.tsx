"use client";

import { hex32 } from "@/lib/api";
import type { ProfileStats } from "@/lib/types";
import wbStyles from "./Workbench.module.css";
import vizStyles from "./Visualizers.module.css";
import styles from "./Panels.module.css";

interface ProfilerPanelProps {
  profile: ProfileStats;
}

const MIX_LABELS: Array<[string, string]> = [
  ["alu", "ALU"],
  ["load", "Load"],
  ["store", "Store"],
  ["branch", "Branch"],
  ["jump", "Jump"],
  ["mul_div", "M-Ext"],
  ["csr_system", "CSR / Sys"],
];

export function ProfilerPanel({ profile }: ProfilerPanelProps) {
  const cpi = profile.cpi_breakdown;
  const totalCycles = Math.max(1, cpi.mcycle);
  const idealPct = Math.min(100, (cpi.ideal_cycles / totalCycles) * 100);
  const stallPct = Math.min(100 - idealPct, (cpi.total_stalls / totalCycles) * 100);
  const flushPct = Math.min(100 - idealPct - stallPct, (cpi.total_flushes / totalCycles) * 100);

  const maxMix = Math.max(1, ...Object.values(profile.instruction_mix));

  return (
    <div data-testid="profiler-panel">
      <div className={vizStyles.block}>
        <div className={vizStyles.metaRow}>
          <strong style={{ color: "var(--accent)" }}>CPI {cpi.cpi.toFixed(2)}</strong>
          <span>IPC {cpi.ipc.toFixed(2)}</span>
          <span>Retired {profile.total_retired}</span>
          <span>RV32C {profile.compressed_pct.toFixed(0)}%</span>
          <span style={{ marginLeft: "auto", color: "var(--fg-dim)" }}>
            Load-Use {cpi.load_use_stalls} · Cache {cpi.icache_stalls + cpi.dcache_stalls} · Flush{" "}
            {cpi.total_flushes}
          </span>
        </div>

        <div className={styles.barTrack} aria-label="Cycle breakdown bar">
          <div style={{ width: `${idealPct}%`, background: "var(--accent)" }} title="Ideal" />
          <div style={{ width: `${stallPct}%`, background: "var(--yellow)" }} title="Stalls" />
          <div style={{ width: `${flushPct}%`, background: "var(--red)" }} title="Flushes" />
        </div>
      </div>

      <div className={vizStyles.block}>
        <div className={vizStyles.sectionHead}>
          <h3 className={vizStyles.sectionTitle}>Instruction mix</h3>
        </div>
        {MIX_LABELS.map(([key, label]) => {
          const count = profile.instruction_mix[key] ?? 0;
          const pct = (count / maxMix) * 100;
          return (
            <div key={key} className={styles.mixRow}>
              <span style={{ color: "var(--fg-secondary)" }}>{label}</span>
              <div className={styles.mixBar}>
                <div className={styles.mixFill} style={{ width: `${pct}%` }} />
              </div>
              <span className="mono" style={{ textAlign: "right", color: "var(--fg-dim)" }}>
                {count}
              </span>
            </div>
          );
        })}
      </div>

      {profile.hotspots.length > 0 && (
        <div className={vizStyles.block} style={{ padding: 0 }}>
          <table className={wbStyles.dataTable}>
            <thead>
              <tr>
                <th>PC</th>
                <th>Symbol</th>
                <th>Inst</th>
                <th style={{ textAlign: "right" }}>Hits</th>
              </tr>
            </thead>
            <tbody>
              {profile.hotspots.slice(0, 8).map((h) => (
                <tr key={h.pc}>
                  <td style={{ color: "var(--fg-dim)" }}>{hex32(h.pc)}</td>
                  <td style={{ color: "var(--accent)" }}>{h.symbol ?? "-"}</td>
                  <td>{h.mnemonic}</td>
                  <td style={{ textAlign: "right" }}>{h.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
