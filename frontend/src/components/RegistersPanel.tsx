"use client";

import { useMemo, useState } from "react";
import { hex32 } from "@/lib/api";
import type { CsrEntry, RegisterEntry, WatchpointEntry } from "@/lib/types";
import styles from "./Workbench.module.css";

interface RegistersPanelProps {
  registers: RegisterEntry[];
  csrs: CsrEntry[];
  watchpoints: WatchpointEntry[];
  onToggleRegisterWatch: (regIdx: number, active: boolean) => void;
}

export function RegistersPanel({
  registers,
  csrs,
  watchpoints,
  onToggleRegisterWatch,
}: RegistersPanelProps) {
  const [tab, setTab] = useState<"gp" | "csr">("gp");
  const watchedRegs = useMemo(
    () => new Set(watchpoints.filter((w) => w.kind === "register").map((w) => w.target)),
    [watchpoints]
  );

  return (
    <section className={styles.pane} aria-label="Registers">
      <div className={styles.paneBar}>
        <div className={styles.tabStrip} role="tablist" aria-label="Register banks">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "gp"}
            className={`${styles.tabBtn} ${tab === "gp" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("gp")}
          >
            GP
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "csr"}
            className={`${styles.tabBtn} ${tab === "csr" ? styles.tabBtnActive : ""}`}
            onClick={() => setTab("csr")}
          >
            CSR
          </button>
        </div>
        <div className={styles.spacer} />
        <span className={styles.paneMeta}>{tab === "gp" ? "x0–x31" : "Zicsr"}</span>
      </div>

      <div className={styles.panelBody}>
        {tab === "gp" ? (
          <table className={`${styles.dataTable} ${styles.dataTableCompact}`}>
            <thead>
              <tr>
                <th style={{ width: 14 }} />
                <th style={{ width: 24, textAlign: "right" }}>#</th>
                <th style={{ width: 38 }}>ABI</th>
                <th>Value</th>
                <th style={{ width: 22, textAlign: "center" }}>W</th>
              </tr>
            </thead>
            <tbody>
              {registers.map((r) => {
                const watched = watchedRegs.has(r.idx);
                return (
                  <tr
                    key={r.idx}
                    data-changed={r.changed ? "true" : "false"}
                    className={r.changed ? styles.rowChanged : undefined}
                  >
                    <td style={{ color: "var(--green)", textAlign: "center" }}>
                      {r.changed ? "▸" : ""}
                    </td>
                    <td style={{ color: "var(--fg-dim)", textAlign: "right" }}>{r.idx}</td>
                    <td style={{ color: r.changed ? "var(--fg)" : "var(--fg-secondary)" }}>
                      {r.abi}
                    </td>
                    <td
                      className={
                        r.changed
                          ? styles.valChanged
                          : r.value === 0
                            ? styles.valMuted
                            : undefined
                      }
                    >
                      {hex32(r.value)}
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {r.idx > 0 && (
                        <button
                          type="button"
                          className={`${styles.watchBtn} ${watched ? styles.watchBtnActive : ""}`}
                          aria-label={`Toggle watchpoint on x${r.idx} ${r.abi}`}
                          aria-pressed={watched}
                          onClick={() => onToggleRegisterWatch(r.idx, !watched)}
                        >
                          {watched ? "●" : "·"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className={`${styles.dataTable} ${styles.dataTableCompact}`}>
            <thead>
              <tr>
                <th style={{ width: 14 }} />
                <th>CSR</th>
                <th>Addr</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {csrs.map((c) => (
                <tr
                  key={c.addr}
                  data-changed={c.changed ? "true" : "false"}
                  className={c.changed ? styles.rowChanged : undefined}
                >
                  <td style={{ color: "var(--green)", textAlign: "center" }}>
                    {c.changed ? "▸" : ""}
                  </td>
                  <td style={{ color: c.changed ? "var(--fg)" : "var(--fg-secondary)" }}>
                    {c.name}
                  </td>
                  <td style={{ color: "var(--fg-dim)" }}>
                    0x{c.addr.toString(16).padStart(3, "0")}
                  </td>
                  <td
                    className={
                      c.changed
                        ? styles.valChanged
                        : c.value === 0
                          ? styles.valMuted
                          : undefined
                    }
                  >
                    {hex32(c.value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
