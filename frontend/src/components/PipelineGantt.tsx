"use client";

import { useMemo } from "react";
import type { PipelineTraceEntry } from "@/lib/types";
import styles from "./Visualizers.module.css";

interface PipelineGanttProps {
  trace: PipelineTraceEntry[];
  totalCycles: number;
}

const STAGE_COLOR: Record<string, string> = {
  IF: "var(--accent)",
  ID: "var(--cyan)",
  EX: "var(--green)",
  MEM: "var(--yellow)",
  WB: "var(--fg)",
};

export function PipelineGantt({ trace, totalCycles }: PipelineGanttProps) {
  const { clocks, rows } = useMemo(() => {
    if (trace.length === 0) return { clocks: [] as number[], rows: [] };
    const clockList = trace.map((t) => t.cycle);
    const byId = new Map<
      number,
      {
        id: number;
        mnemonic: string;
        firstCycle: number;
        cells: Map<number, { stage: string; stall: boolean; flush: boolean }>;
      }
    >();

    const latchToStage: Record<string, string> = {
      "IF/ID": "IF",
      "ID/EX": "ID",
      "EX/MEM": "EX",
      "MEM/WB": "MEM",
    };

    for (const entry of trace) {
      const c = entry.cycle;
      for (const [latchKey, stageName] of Object.entries(latchToStage)) {
        const slot = entry.slots[latchKey as keyof typeof entry.slots];
        if (!slot) continue;
        let row = byId.get(slot.fetch_id);
        if (!row) {
          row = {
            id: slot.fetch_id,
            mnemonic: slot.mnemonic,
            firstCycle: c,
            cells: new Map(),
          };
          byId.set(slot.fetch_id, row);
        }
        row.cells.set(c, {
          stage: stageName,
          stall: Boolean(entry.stall && entry.hazard_stall_stage === stageName),
          flush: Boolean(entry.flush && (stageName === "IF" || stageName === "ID")),
        });
      }
      if (entry.cache_stall?.slot) {
        const cs = entry.cache_stall;
        let row = byId.get(cs.slot!.fetch_id);
        if (!row) {
          row = {
            id: cs.slot!.fetch_id,
            mnemonic: cs.slot!.mnemonic,
            firstCycle: c,
            cells: new Map(),
          };
          byId.set(cs.slot!.fetch_id, row);
        }
        row.cells.set(c, { stage: cs.stage, stall: true, flush: false });
      }
      if (entry.retired !== null) {
        const row = byId.get(entry.retired);
        if (row) {
          row.cells.set(c, { stage: "WB", stall: false, flush: false });
        }
      }
    }

    const sortedRows = Array.from(byId.values()).sort((a, b) => a.firstCycle - b.firstCycle);
    return { clocks: clockList, rows: sortedRows };
  }, [trace]);

  if (trace.length === 0) {
    return (
      <div className={styles.emptyLine} data-testid="pipeline-gantt">
        Step to populate timing table
      </div>
    );
  }

  const latestCycle = clocks[clocks.length - 1];

  return (
    <div data-testid="pipeline-gantt">
      <div className={styles.block} style={{ paddingTop: 6, paddingBottom: 6 }}>
        <div className={styles.sectionHead} style={{ marginBottom: 0 }}>
          <span className={styles.sectionTitle}>Cycle table</span>
          <span className={styles.detail} style={{ marginTop: 0 }}>
            C{clocks[0]}–C{latestCycle} ({totalCycles} total) · {rows.length} inst
          </span>
        </div>
      </div>
      <div className={styles.ganttWrap}>
        <table className={styles.ganttTable}>
          <thead>
            <tr>
              <th>Inst</th>
              {clocks.map((c) => (
                <th key={c} className={c === latestCycle ? styles.ganttCurrent : undefined}>
                  C{c}
                  {c === latestCycle ? "*" : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ color: "var(--fg)", fontWeight: 500 }}>{r.mnemonic}</td>
                {clocks.map((c) => {
                  const cell = r.cells.get(c);
                  const isCur = c === latestCycle;
                  return (
                    <td
                      key={c}
                      className={isCur ? styles.ganttCurrent : undefined}
                      style={{
                        color: cell
                          ? cell.flush
                            ? "var(--red)"
                            : STAGE_COLOR[cell.stage] ?? "var(--fg)"
                          : undefined,
                        fontWeight: cell ? 600 : 400,
                        textDecoration: cell?.flush ? "line-through" : undefined,
                      }}
                    >
                      {cell ? cell.stage : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
