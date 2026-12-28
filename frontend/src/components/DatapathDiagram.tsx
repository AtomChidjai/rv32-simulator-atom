"use client";

import { useState } from "react";
import { hex32 } from "@/lib/api";
import type { PipelineState } from "@/lib/types";
import wbStyles from "./Workbench.module.css";
import styles from "./Visualizers.module.css";

interface DatapathDiagramProps {
  pipeline: PipelineState;
  forwardingEnabled: boolean;
  predictors: string[];
  onChangeForwarding: (enabled: boolean) => void;
  onChangePredictor: (mode: string) => void;
}

const PREDICTOR_LABELS: Record<string, string> = {
  nottaken: "Not-Taken",
  taken: "Taken",
  btfnt: "BTFNT",
  "1bit": "1-Bit BHT",
  "2bit": "2-Bit BHT",
  btb: "2-Bit BTB",
};

type LatchKey = "IF/ID" | "ID/EX" | "EX/MEM" | "MEM/WB";

export function DatapathDiagram({
  pipeline,
  forwardingEnabled,
  predictors,
  onChangeForwarding,
  onChangePredictor,
}: DatapathDiagramProps) {
  const [selectedLatch, setSelectedLatch] = useState<LatchKey | null>(null);

  const stages = [
    { id: "IF", unit: "IMEM", x: 10, slot: pipeline.latches["IF/ID"] },
    { id: "ID", unit: "RegFile", x: 158, slot: pipeline.latches["ID/EX"] },
    { id: "EX", unit: "ALU", x: 306, slot: pipeline.latches["EX/MEM"] },
    { id: "MEM", unit: "DMEM", x: 454, slot: pipeline.latches["MEM/WB"] },
    { id: "WB", unit: "Writeback", x: 602, slot: null },
  ] as const;

  const latchPositions: Array<{ key: LatchKey; x: number }> = [
    { key: "IF/ID", x: 114 },
    { key: "ID/EX", x: 262 },
    { key: "EX/MEM", x: 410 },
    { key: "MEM/WB", x: 558 },
  ];

  const cpi = pipeline.minstret > 0 ? pipeline.mcycle / pipeline.minstret : 0;
  const bp = pipeline.branch_prediction;
  const activeFwds = pipeline.last_forwarding;
  const hasExMemFwd = activeFwds.some((f) => f.src_stage === "EX/MEM");
  const hasMemWbFwd = activeFwds.some((f) => f.src_stage === "MEM/WB");
  const inspectedLatch = selectedLatch ? pipeline.latches[selectedLatch] : null;

  return (
    <div className={styles.block} data-testid="datapath-diagram">
      <div className={styles.controlsBand}>
        <label
          htmlFor="pipeline-forwarding"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          <input
            id="pipeline-forwarding"
            name="pipeline_forwarding"
            type="checkbox"
            className={styles.checkbox}
            checked={forwardingEnabled}
            onChange={(e) => onChangeForwarding(e.target.checked)}
            data-testid="pipeline-forwarding"
          />
          Forwarding
        </label>

        <select
          id="pipeline-predictor"
          name="pipeline_predictor"
          aria-label="Branch predictor"
          data-testid="pipeline-predictor"
          className={wbStyles.select}
          value={pipeline.predictor_mode}
          onChange={(e) => onChangePredictor(e.target.value)}
        >
          {(predictors.length ? predictors : Object.keys(PREDICTOR_LABELS)).map((p) => (
            <option key={p} value={p}>
              {PREDICTOR_LABELS[p] ?? p}
            </option>
          ))}
        </select>

        {activeFwds.map((f, i) => (
          <span key={i} className={`${styles.badge} ${styles.badgeFwd}`} data-testid="fwd-badge">
            FWD {f.src_stage}→EX.{f.dst_operand} (x{f.reg}={hex32(f.value)})
          </span>
        ))}
        {pipeline.last_stall_reason && (
          <span className={`${styles.badge} ${styles.badgeStall}`} data-testid="stall-badge">
            Stall: {pipeline.last_stall_reason}
          </span>
        )}
        {pipeline.last_flush_reason && (
          <span className={`${styles.badge} ${styles.badgeFlush}`} data-testid="flush-badge">
            Flush: {pipeline.last_flush_reason}
          </span>
        )}

        <span className={styles.detail} style={{ marginLeft: "auto", marginTop: 0 }}>
          BP {bp.correct}/{bp.total} ({bp.accuracy.toFixed(0)}%)
        </span>
      </div>

      <div className={styles.svgWrap}>
        <svg
          viewBox="0 0 700 144"
          className={styles.datapathSvg}
          role="img"
          aria-label="5-stage RISC-V pipeline datapath"
        >
          <defs>
            <pattern
              id="latch-hatch"
              width="6"
              height="6"
              patternTransform="rotate(45 0 0)"
              patternUnits="userSpaceOnUse"
            >
              <rect width="6" height="6" fill="var(--bg)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--border)" strokeWidth="1.5" />
            </pattern>
            <marker
              id="arrow-bus"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--fg-secondary)" />
            </marker>
            <marker
              id="arrow-fwd"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--green)" />
            </marker>
          </defs>

          {/* Orthogonal stage data bus wires */}
          {[98, 246, 394, 542].map((x1, i) => (
            <g key={i}>
              <line
                x1={x1}
                y1={56}
                x2={x1 + 16}
                y2={56}
                stroke="var(--fg-secondary)"
                strokeWidth={1.25}
              />
              <line
                x1={x1 + 44}
                y1={56}
                x2={x1 + 58}
                y2={56}
                stroke="var(--fg-secondary)"
                strokeWidth={1.25}
                markerEnd="url(#arrow-bus)"
              />
            </g>
          ))}

          {/* Five ruled pipeline stages */}
          {stages.map((st) => {
            const hasInst = st.slot !== null && !st.slot.bubble;
            const isStalled =
              (pipeline.last_stall_reason === "icache_miss" && st.id === "IF") ||
              (pipeline.last_stall_reason === "load_use" && st.id === "ID") ||
              ((pipeline.last_stall_reason === "raw_no_fwd" ||
                pipeline.last_stall_reason === "csr_hazard") &&
                st.id === "EX") ||
              (pipeline.last_stall_reason === "dcache_miss" && st.id === "MEM");
            const isFlushed =
              Boolean(pipeline.last_flush_reason) && (st.id === "IF" || st.id === "ID");
            const boxClass = isFlushed
              ? `${styles.stageBox} ${styles.stageBoxFlush}`
              : isStalled
                ? `${styles.stageBox} ${styles.stageBoxStall}`
                : hasInst
                  ? `${styles.stageBox} ${styles.stageBoxActive}`
                  : styles.stageBox;

            return (
              <g key={st.id}>
                <rect x={st.x} y={16} width={88} height={80} rx={0} className={boxClass} />
                <rect
                  x={st.x}
                  y={16}
                  width={88}
                  height={22}
                  rx={0}
                  fill="var(--bg)"
                  stroke="none"
                />
                <line
                  x1={st.x}
                  y1={38}
                  x2={st.x + 88}
                  y2={38}
                  stroke="var(--border-strong)"
                  strokeWidth={1}
                />
                <text
                  x={st.x + 7}
                  y={31}
                  fill="var(--fg)"
                  fontFamily="var(--mono-font)"
                  fontSize="11"
                  fontWeight="600"
                >
                  {st.id}
                </text>
                <text
                  x={st.x + 81}
                  y={31}
                  textAnchor="end"
                  fill="var(--fg-dim)"
                  fontFamily="var(--ui-font)"
                  fontSize="11"
                >
                  {st.unit}
                </text>
                <text
                  x={st.x + 44}
                  y={64}
                  textAnchor="middle"
                  fill={hasInst ? "var(--accent)" : "var(--fg-dim)"}
                  fontFamily="var(--mono-font)"
                  fontSize="12"
                  fontWeight={hasInst ? "600" : "400"}
                >
                  {st.slot === null
                    ? "—"
                    : st.slot.bubble
                      ? "nop"
                      : st.slot.mnemonic ?? "?"}
                </text>
                {hasInst && st.slot && (
                  <text
                    x={st.x + 44}
                    y={84}
                    textAnchor="middle"
                    fill="var(--fg-dim)"
                    fontFamily="var(--mono-font)"
                    fontSize="11"
                  >
                    {(st.slot.pc >>> 0).toString(16).padStart(8, "0")}
                  </text>
                )}
              </g>
            );
          })}

          {/* Patterson & Hennessy hatched vertical pipeline register barriers */}
          {latchPositions.map(({ key, x }) => {
            const latch = pipeline.latches[key];
            const isSelected = selectedLatch === key;
            return (
              <g
                key={key}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${key} latch`}
                onClick={() => setSelectedLatch(isSelected ? null : key)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedLatch(isSelected ? null : key);
                  }
                }}
              >
                <rect
                  x={x}
                  y={10}
                  width={28}
                  height={92}
                  rx={0}
                  fill={isSelected ? "var(--accent-soft)" : "url(#latch-hatch)"}
                  className={`${styles.latchBox} ${isSelected ? styles.latchBoxSelected : ""}`}
                />
                <rect
                  x={x + 5}
                  y={30}
                  width={18}
                  height={52}
                  fill="var(--panel)"
                  opacity={0.92}
                />
                <text
                  x={x + 14}
                  y={56}
                  textAnchor="middle"
                  fill={latch.bubble ? "var(--fg-dim)" : "var(--fg)"}
                  fontFamily="var(--mono-font)"
                  fontSize="11"
                  fontWeight="500"
                  transform={`rotate(-90 ${x + 14} 56)`}
                >
                  {key}
                </text>
              </g>
            );
          })}

          {/* Orthogonal schematic forwarding buses with junction dots */}
          {hasExMemFwd && (
            <g data-testid="fwd-arc-exmem">
              <circle cx="424" cy="102" r="2.5" fill="var(--green)" />
              <path
                d="M 424 102 L 424 120 L 340 120 L 340 98"
                className={styles.fwdArc}
                markerEnd="url(#arrow-fwd)"
              />
            </g>
          )}
          {hasMemWbFwd && (
            <g data-testid="fwd-arc-memwb">
              <circle cx="572" cy="102" r="2.5" fill="var(--green)" />
              <path
                d="M 572 102 L 572 134 L 360 134 L 360 98"
                className={styles.fwdArc}
                markerEnd="url(#arrow-fwd)"
              />
            </g>
          )}
        </svg>
      </div>

      {selectedLatch && inspectedLatch && (
        <div className={styles.detail} data-testid="latch-inspector">
          <strong>{selectedLatch}</strong>:{" "}
          {inspectedLatch.bubble
            ? "bubble"
            : `${inspectedLatch.mnemonic} @ ${hex32(inspectedLatch.pc)} (#${inspectedLatch.fetch_id})`}
        </div>
      )}

      <div className={styles.metricsLine}>
        <span className={styles.metricItem}>
          <span className={styles.metricLabel}>mcycle</span>
          <span>{pipeline.mcycle}</span>
        </span>
        <span className={styles.metricItem}>
          <span className={styles.metricLabel}>minstret</span>
          <span>{pipeline.minstret}</span>
        </span>
        <span className={styles.metricItem}>
          <span className={styles.metricLabel}>CPI</span>
          <span style={{ color: "var(--accent)", fontWeight: 600 }}>{cpi.toFixed(2)}</span>
        </span>
        <span className={styles.metricItem}>
          <span className={styles.metricLabel}>stalls</span>
          <span style={{ color: pipeline.stalls > 0 ? "var(--yellow)" : "var(--fg)" }}>
            {pipeline.stalls}
          </span>
        </span>
        <span className={styles.metricItem}>
          <span className={styles.metricLabel}>flushes</span>
          <span style={{ color: pipeline.flushes > 0 ? "var(--red)" : "var(--fg)" }}>
            {pipeline.flushes}
          </span>
        </span>
      </div>
    </div>
  );
}
