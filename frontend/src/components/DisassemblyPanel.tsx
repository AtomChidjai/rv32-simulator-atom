"use client";

import { useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { hex32 } from "@/lib/api";
import type { BreakpointEntry, DisasmRow } from "@/lib/types";
import styles from "./Workbench.module.css";

interface DisassemblyPanelProps {
  rows: DisasmRow[];
  activePc: number;
  breakpoints: BreakpointEntry[];
  onToggleBreakpoint: (addr: number) => void;
}

const REG_RE = /^(x[0-9]{1,2}|zero|ra|sp|gp|tp|t[0-6]|s[0-9]|s1[01]|a[0-7]|fp)$/;
const NUM_RE = /^-?(0x[0-9a-fA-F]+|[0-9]+)$/;

function renderOperands(text: string | null) {
  if (!text) return null;
  const parts = text.split(/([,\s()]+)/);
  return parts.map((part, idx) => {
    if (REG_RE.test(part)) {
      return (
        <span key={idx} style={{ color: "var(--cyan)" }}>
          {part}
        </span>
      );
    }
    if (NUM_RE.test(part)) {
      return (
        <span key={idx} style={{ color: "var(--green)" }}>
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function DisassemblyPanel({
  rows,
  activePc,
  breakpoints,
  onToggleBreakpoint,
}: DisassemblyPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bpSet = useMemo(() => new Set(breakpoints.map((b) => b.addr)), [breakpoints]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === "symbol" ? 28 : 24),
    overscan: 14,
  });

  if (rows.length === 0) {
    return (
      <div
        className={styles.panelBody}
        style={{ justifyContent: "center", alignItems: "center", color: "var(--fg-dim)" }}
      >
        Compile to disassemble
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  const renderRows =
    virtualItems.length > 0
      ? virtualItems
      : rows.slice(0, 60).map((_, index) => ({
          index,
          start: index * 24,
          size: 24,
          key: index,
        }));

  return (
    <div ref={scrollRef} className={styles.panelBody} role="region" aria-label="Disassembly">
      <div className={styles.disasmHead} aria-hidden="true">
        <span />
        <span />
        <span>PC</span>
        <span>Op</span>
        <span>Operands</span>
        <span style={{ textAlign: "right" }}>Line</span>
      </div>
      <div
        style={{
          height: `${Math.max(virtualizer.getTotalSize(), renderRows.length * 24)}px`,
          position: "relative",
          width: "100%",
        }}
      >
        {renderRows.map((vItem) => {
          const row = rows[vItem.index];
          if (!row) return null;
          if (row.kind === "symbol") {
            return (
              <div
                key={vItem.key}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vItem.start}px)`,
                }}
              >
                <div className={styles.disasmSymbol}>
                  <span style={{ fontWeight: 600, color: "var(--fg)" }}>{row.label}</span>
                  <span style={{ color: "var(--fg-dim)", fontSize: 11 }}>
                    {row.addr !== null ? hex32(row.addr) : ""}
                  </span>
                </div>
              </div>
            );
          }

          if (row.kind === "inst" && row.addr !== null) {
            const addr = row.addr;
            const isCurrent = addr === activePc;
            const isBp = bpSet.has(addr);
            return (
              <div
                key={vItem.key}
                role="button"
                tabIndex={0}
                data-testid="asm-line"
                data-addr={addr.toString(16).padStart(8, "0")}
                aria-pressed={isBp}
                aria-label={`Toggle breakpoint at ${hex32(addr)}`}
                className={`${styles.disasmRow} ${isCurrent ? styles.disasmCurrent : ""}`}
                onClick={() => onToggleBreakpoint(addr)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onToggleBreakpoint(addr);
                  }
                }}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vItem.start}px)`,
                }}
              >
                <span className={styles.bpDot} aria-hidden="true">
                  {isBp ? "●" : ""}
                </span>
                <span className={styles.pcArrow} aria-hidden="true">
                  {isCurrent ? "▸" : ""}
                </span>
                <span style={{ color: "var(--fg-dim)" }}>
                  {(addr >>> 0).toString(16).padStart(8, "0")}
                </span>
                <span className={styles.mnemonic}>{row.mnemonic}</span>
                <span>{renderOperands(row.operands)}</span>
                <span className={styles.lineTag}>
                  {row.source_line !== null ? `L${row.source_line}` : ""}
                </span>
              </div>
            );
          }

          return (
            <div
              key={vItem.key}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vItem.start}px)`,
                color: "var(--fg-dim)",
                padding: "2px 12px",
                fontFamily: "var(--mono-font)",
                fontSize: "12px",
              }}
            >
              {row.label}
            </div>
          );
        })}
      </div>
    </div>
  );
}
