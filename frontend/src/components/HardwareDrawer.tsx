"use client";

import { useEffect, useRef, useState } from "react";
import { hex32 } from "@/lib/api";
import type { PeripheralsState, ThemeMode, TrapEntry } from "@/lib/types";
import wbStyles from "./Workbench.module.css";
import vizStyles from "./Visualizers.module.css";
import styles from "./Panels.module.css";

interface HardwareDrawerProps {
  open: boolean;
  initialTab?: "terminal" | "peripherals" | "traps";
  theme: ThemeMode;
  terminalOutput: string;
  waitingForInput: boolean;
  peripherals: PeripheralsState;
  traps: TrapEntry[];
  onClose: () => void;
  onSendInput: (text: string) => void;
  onSetSwitches: (value: number) => void;
  onTriggerInterrupt: (kind: "external" | "software") => void;
}

export function HardwareDrawer({
  open,
  initialTab = "terminal",
  theme,
  terminalOutput,
  waitingForInput,
  peripherals,
  traps,
  onClose,
  onSendInput,
  onSetSwitches,
  onTriggerInterrupt,
}: HardwareDrawerProps) {
  const [tab, setTab] = useState<"terminal" | "peripherals" | "traps">(initialTab);
  const [inputLine, setInputLine] = useState("");
  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<import("@xterm/xterm").Terminal | null>(null);
  const writtenLenRef = useRef(0);
  const onSendRef = useRef(onSendInput);
  onSendRef.current = onSendInput;

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // Mount xterm.js once; survive theme switches via terminal.options.theme.
  useEffect(() => {
    let disposed = false;
    async function mountXterm() {
      if (!termContainerRef.current || termRef.current) return;
      try {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
        ]);
        if (disposed || !termContainerRef.current) return;
        const term = new Terminal({
          cursorBlink: true,
          fontSize: 12,
          fontFamily: "JetBrains Mono, ui-monospace, monospace",
          theme:
            theme === "dark"
              ? { background: "#141820", foreground: "#eef1f6", cursor: "#f0b72b" }
              : { background: "#ffffff", foreground: "#111318", cursor: "#203063" },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(termContainerRef.current);
        try {
          fit.fit();
        } catch {
          // jsdom / hidden container guard
        }
        term.onData((data) => {
          onSendRef.current(data);
        });
        termRef.current = term;
        if (terminalOutput) {
          term.write(terminalOutput.replace(/\n/g, "\r\n"));
          writtenLenRef.current = terminalOutput.length;
        }
      } catch {
        // Fallback plain output stays visible in environments without canvas
      }
    }
    void mountXterm();
    return () => {
      disposed = true;
      termRef.current?.dispose();
      termRef.current = null;
      writtenLenRef.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme =
      theme === "dark"
        ? { background: "#141820", foreground: "#eef1f6", cursor: "#f0b72b" }
        : { background: "#ffffff", foreground: "#111318", cursor: "#203063" };
  }, [theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (terminalOutput.length < writtenLenRef.current) {
      term.reset();
      writtenLenRef.current = 0;
    }
    if (terminalOutput.length > writtenLenRef.current) {
      const delta = terminalOutput.slice(writtenLenRef.current);
      term.write(delta.replace(/\n/g, "\r\n"));
      writtenLenRef.current = terminalOutput.length;
    }
  }, [terminalOutput]);

  return (
    <>
      {open && <div className={styles.drawerBackdrop} onClick={onClose} aria-hidden="true" />}
      <aside
        className={`${styles.drawer} ${open ? styles.drawerOpen : ""}`}
        aria-label="Hardware, terminal, and trap drawer"
        aria-hidden={!open}
        data-testid="hardware-drawer"
      >
        <div className={wbStyles.paneBar}>
          <div className={wbStyles.tabStrip} role="tablist" aria-label="Hardware tools">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "terminal"}
              className={`${wbStyles.tabBtn} ${tab === "terminal" ? wbStyles.tabBtnActive : ""}`}
              onClick={() => setTab("terminal")}
            >
              Terminal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "peripherals"}
              className={`${wbStyles.tabBtn} ${tab === "peripherals" ? wbStyles.tabBtnActive : ""}`}
              onClick={() => setTab("peripherals")}
            >
              Peripherals
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "traps"}
              className={`${wbStyles.tabBtn} ${tab === "traps" ? wbStyles.tabBtnActive : ""}`}
              onClick={() => setTab("traps")}
            >
              Trap log ({traps.length})
            </button>
          </div>
          <div className={wbStyles.spacer} />
          <button
            type="button"
            className={wbStyles.btn}
            aria-label="Close drawer"
            data-testid="close-drawer"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className={styles.drawerBody}>
          {/* Keep terminal mounted so output survives tab switches */}
          <div
            style={{
              display: tab === "terminal" ? "flex" : "none",
              flexDirection: "column",
              flex: 1,
              minHeight: 0,
              gap: 8,
            }}
          >
            <div ref={termContainerRef} className={styles.termBox} />
            <pre
              data-testid="terminal-output"
              style={{
                margin: 0,
                padding: 8,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                fontFamily: "var(--mono-font)",
                fontSize: 12,
                maxHeight: 110,
                overflow: "auto",
                whiteSpace: "pre-wrap",
              }}
            >
              {terminalOutput || "(empty)"}
            </pre>
            <div className={wbStyles.controlsRow} style={{ marginBottom: 0 }}>
              <input
                id="terminal-input"
                name="terminal_input"
                type="text"
                placeholder={waitingForInput ? "Waiting for stdin" : "stdin"}
                aria-label="Terminal input"
                data-testid="terminal-input"
                className={wbStyles.input}
                style={{ flex: 1 }}
                value={inputLine}
                onChange={(e) => setInputLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && inputLine) {
                    onSendInput(inputLine + "\n");
                    setInputLine("");
                  }
                }}
              />
              <button
                type="button"
                className={wbStyles.btn}
                data-testid="terminal-send"
                onClick={() => {
                  if (inputLine) {
                    onSendInput(inputLine);
                    setInputLine("");
                  }
                }}
              >
                Send
              </button>
            </div>
          </div>

          {tab === "peripherals" && (
            <div data-testid="peripherals-panel">
              <div className={vizStyles.block} style={{ paddingLeft: 0, paddingRight: 0 }}>
                <div className={vizStyles.sectionHead}>
                  <h3 className={vizStyles.sectionTitle}>LED bar · 0x10000100</h3>
                  <span className="mono" style={{ color: "var(--accent)", fontSize: 12 }}>
                    0x{peripherals.led_bar.toString(16).padStart(2, "0")}
                  </span>
                </div>
                <div className={styles.ledBar} data-testid="led-bar">
                  {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => {
                    const on = Boolean((peripherals.led_bar >> bit) & 1);
                    return (
                      <span
                        key={bit}
                        data-led-on={on ? "true" : "false"}
                        className={`${styles.ledLamp} ${on ? styles.ledLampOn : ""}`}
                      >
                        {bit}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className={vizStyles.block} style={{ paddingLeft: 0, paddingRight: 0 }}>
                <div className={vizStyles.sectionHead}>
                  <h3 className={vizStyles.sectionTitle}>DIP switches · 0x10000104</h3>
                  <span className="mono" style={{ color: "var(--fg-secondary)", fontSize: 12 }}>
                    0x{peripherals.switches.toString(16).padStart(2, "0")}
                  </span>
                </div>
                <div className={styles.ledBar}>
                  {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => {
                    const on = Boolean((peripherals.switches >> bit) & 1);
                    return (
                      <button
                        key={bit}
                        type="button"
                        aria-label={`Toggle switch ${bit}`}
                        aria-pressed={on}
                        className={`${styles.switchBtn} ${on ? styles.switchBtnOn : ""}`}
                        onClick={() => onSetSwitches(peripherals.switches ^ (1 << bit))}
                      >
                        S{bit}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={vizStyles.block} style={{ paddingLeft: 0, paddingRight: 0 }}>
                <div className={vizStyles.sectionHead}>
                  <h3 className={vizStyles.sectionTitle}>16×16 RGB565 matrix · 0x10000200</h3>
                </div>
                <div className={styles.matrixGrid} data-testid="led-matrix">
                  {peripherals.matrix_hex.map((hex, i) => (
                    <div
                      key={i}
                      className={styles.matrixPixel}
                      style={{
                        backgroundColor: peripherals.matrix_rgb565[i] ? hex : "var(--bg)",
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === "traps" && (
            <div data-testid="traps-panel">
              <div className={wbStyles.controlsRow}>
                <button
                  type="button"
                  className={`${wbStyles.btn} ${wbStyles.btnDanger}`}
                  onClick={() => onTriggerInterrupt("external")}
                >
                  External IRQ
                </button>
                <button
                  type="button"
                  className={`${wbStyles.btn} ${wbStyles.btnWarn}`}
                  onClick={() => onTriggerInterrupt("software")}
                >
                  Software IRQ
                </button>
              </div>
              {traps.length === 0 ? (
                <div style={{ color: "var(--fg-dim)", padding: "8px 0" }}>No traps</div>
              ) : (
                [...traps].reverse().map((t, idx) => (
                  <div
                    key={idx}
                    className={vizStyles.block}
                    style={{ paddingLeft: 0, paddingRight: 0 }}
                  >
                    <div className={vizStyles.metaRow}>
                      <strong style={{ color: t.kind === "INT" ? "var(--yellow)" : "var(--red)" }}>
                        {t.kind}
                      </strong>
                      <span style={{ color: "var(--fg)" }}>{t.cause_name}</span>
                      <span style={{ marginLeft: "auto" }}>C{t.cycle}</span>
                    </div>
                    <div className={vizStyles.detail}>
                      mepc {hex32(t.mepc)} · mtvec {hex32(t.mtvec)} · mtval {hex32(t.mtval)}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
