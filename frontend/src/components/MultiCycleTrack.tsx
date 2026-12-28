"use client";

import { hex32 } from "@/lib/api";
import type { MultiCycleState } from "@/lib/types";
import styles from "./Visualizers.module.css";

interface MultiCycleTrackProps {
  mc: MultiCycleState;
}

export function MultiCycleTrack({ mc }: MultiCycleTrackProps) {
  if (!mc.stages.length || mc.pc === null) {
    return (
      <div className={styles.block} data-testid="mc-idle">
        <div className={styles.metaRow}>
          <span style={{ color: "var(--fg-dim)" }}>Step to fetch next instruction</span>
          <span style={{ marginLeft: "auto" }}>
            mcycle {mc.mcycle} · minstret {mc.minstret} · CPI {mc.cpi.toFixed(2)}
          </span>
        </div>
      </div>
    );
  }

  const clockStr = `${mc.active_idx + 1}/${mc.stages.length}`;

  return (
    <div className={styles.block} data-testid="mc-track">
      <div className={styles.metaRow}>
        <strong className={styles.mnemonic}>{mc.mnemonic}</strong>
        <span>{hex32(mc.pc)}</span>
        <span style={{ color: "var(--fg-dim)" }}>{mc.inst_size}B</span>
        <span>Stage {clockStr}</span>
        <span style={{ marginLeft: "auto" }}>
          mcycle {mc.mcycle} · minstret {mc.minstret} ·{" "}
          <strong style={{ color: "var(--accent)" }}>CPI {mc.cpi.toFixed(2)}</strong>
        </span>
      </div>
      <div className={styles.mcTrack} role="list" aria-label="Multi-cycle stages">
        {mc.stages.map((st, i) => {
          const isActive = i === mc.active_idx;
          const isComplete = i < mc.active_idx;
          const hasStall = mc.stall_info && mc.stall_info[0] === st;
          return (
            <span
              key={`${st}-${i}`}
              role="listitem"
              aria-current={isActive ? "step" : undefined}
              className={`${styles.mcStage} ${
                isActive
                  ? styles.mcStageActive
                  : isComplete
                    ? styles.mcStageComplete
                    : ""
              }`}
            >
              {st}
              {hasStall && (
                <span className={styles.stallPill}>STALL({mc.stall_info![1]})</span>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}
