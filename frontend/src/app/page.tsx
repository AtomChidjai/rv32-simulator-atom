"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { hex32, simApi } from "@/lib/api";
import { resolveShortcutAction } from "@/lib/shortcuts";
import type {
  CatalogPayload,
  ExecutionMode,
  LinkMode,
  SimulatorState,
  SourceLanguage,
  ThemeMode,
} from "@/lib/types";
import { CodeEditor } from "@/components/CodeEditor";
import { DatapathDiagram } from "@/components/DatapathDiagram";
import { DecodeBitfield } from "@/components/DecodeBitfield";
import { DisassemblyPanel } from "@/components/DisassemblyPanel";
import { HardwareDrawer } from "@/components/HardwareDrawer";
import { MemoryCachePanel } from "@/components/MemoryCachePanel";
import { MultiCycleTrack } from "@/components/MultiCycleTrack";
import { PipelineGantt } from "@/components/PipelineGantt";
import { ProfilerPanel } from "@/components/ProfilerPanel";
import { RegistersPanel } from "@/components/RegistersPanel";
import styles from "@/components/Workbench.module.css";

type BottomTab = "execution" | "memory" | "cache" | "profiler";

const SPEED_OPTIONS = [50, 120, 250, 500, 1000] as const;

export default function SimulatorPage() {
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [simState, setSimState] = useState<SimulatorState | null>(null);
  const [sourceCode, setSourceCode] = useState("");
  const [linkerScript, setLinkerScript] = useState("");
  const [sourceTab, setSourceTab] = useState<"source" | "linker">("source");
  const [exampleId, setExampleId] = useState("instruction-tour");
  const [sourceLanguage, setSourceLanguage] = useState<SourceLanguage>("c");
  const [arch, setArch] = useState("rv32imc_zicsr");
  const [linkMode, setLinkMode] = useState<LinkMode>("no_linker");
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [speedMs, setSpeedMs] = useState(120);
  const [running, setRunning] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>("execution");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"terminal" | "peripherals" | "traps">("terminal");

  const sessionIdRef = useRef<string | null>(null);
  const runTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("rv32i_theme");
      const resolved: ThemeMode = saved === "dark" ? "dark" : "light";
      setTheme(resolved);
      document.documentElement.setAttribute("data-theme", resolved);
    } catch {
      document.documentElement.setAttribute("data-theme", "light");
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {
        localStorage.setItem("rv32i_theme", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const [cat, session] = await Promise.all([simApi.getCatalog(), simApi.createSession()]);
      if (cancelled) return;
      setCatalog(cat);
      setLinkerScript(cat.default_linker_script);
      sessionIdRef.current = session.session_id;
      setSimState(session);

      const params = new URLSearchParams(window.location.search);
      const urlExample = params.get("example") || cat.default_example_id;
      const urlLang = (params.get("lang") === "assembly" ? "assembly" : "c") as SourceLanguage;
      const urlMode = params.get("mode");
      const urlCode = params.get("code");

      let initialCode = "";
      let initialArch = "rv32imc_zicsr";
      let initialLink: LinkMode = "no_linker";
      try {
        const ex = await simApi.getExampleSource(urlExample, urlLang);
        if (cancelled) return;
        setExampleId(ex.id);
        setSourceLanguage(ex.language);
        initialArch = ex.arch;
        initialLink = ex.link_mode;
        initialCode = urlCode ? decodeURIComponent(urlCode) : ex.source;
      } catch {
        const ex = await simApi.getExampleSource(cat.default_example_id, "c");
        if (cancelled) return;
        setExampleId(ex.id);
        initialArch = ex.arch;
        initialLink = ex.link_mode;
        initialCode = ex.source;
      }
      setArch(initialArch);
      setLinkMode(initialLink);
      setSourceCode(initialCode);

      if (urlMode === "single" || urlMode === "multi" || urlMode === "pipe") {
        await simApi.configure(session.session_id, { mode: urlMode });
      }
      const compiled = await simApi.compile(session.session_id, {
        source: initialCode,
        source_language: urlLang,
        arch: initialArch,
        link_mode: initialLink,
        linker_script: cat.default_linker_script,
        example_id: urlExample,
      });
      if (!cancelled) {
        setSimState(compiled);
      }
    }
    void boot();
    return () => {
      cancelled = true;
      if (runTimerRef.current) clearInterval(runTimerRef.current);
    };
  }, []);

  const stopRun = useCallback(() => {
    if (runTimerRef.current) {
      clearInterval(runTimerRef.current);
      runTimerRef.current = null;
    }
    setRunning(false);
  }, []);

  const handleCompile = useCallback(
    async (override?: {
      source?: string;
      lang?: SourceLanguage;
      arch?: string;
      linkMode?: LinkMode;
      exampleId?: string;
    }) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      stopRun();
      setCompiling(true);
      try {
        const next = await simApi.compile(sid, {
          source: override?.source ?? sourceCode,
          source_language: override?.lang ?? sourceLanguage,
          arch: override?.arch ?? arch,
          link_mode: override?.linkMode ?? linkMode,
          linker_script: linkerScript,
          example_id: override?.exampleId ?? exampleId,
        });
        setSimState(next);
      } finally {
        setCompiling(false);
      }
    },
    [arch, exampleId, linkMode, linkerScript, sourceCode, sourceLanguage, stopRun]
  );

  const handleStep = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    const next = await simApi.step(sid);
    setSimState(next);
    if (next.waiting_for_input) {
      setDrawerTab("terminal");
      setDrawerOpen(true);
    }
  }, []);

  const handleStepBack = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    stopRun();
    const next = await simApi.stepBack(sid);
    setSimState(next);
  }, [stopRun]);

  const handleReset = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    stopRun();
    const next = await simApi.reset(sid);
    setSimState(next);
  }, [stopRun]);

  const startRun = useCallback(() => {
    const sid = sessionIdRef.current;
    if (!sid || running) return;
    setRunning(true);
    const tick = async () => {
      try {
        const batch = speedMs <= 50 ? 25 : speedMs <= 150 ? 5 : 1;
        const next = await simApi.run(sid, batch);
        setSimState(next);
        if (next.waiting_for_input) {
          stopRun();
          setDrawerTab("terminal");
          setDrawerOpen(true);
          return;
        }
        if (
          next.halted ||
          next.status.startsWith("Breakpoint") ||
          next.status.startsWith("Watchpoint") ||
          next.status.startsWith("Cycle limit")
        ) {
          stopRun();
        }
      } catch {
        stopRun();
      }
    };
    void tick();
    runTimerRef.current = setInterval(() => void tick(), Math.max(40, speedMs));
  }, [running, speedMs, stopRun]);

  const toggleRun = useCallback(() => {
    if (running) stopRun();
    else startRun();
  }, [running, startRun, stopRun]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveShortcutAction(event);
      if (!action) return;
      event.preventDefault();
      if (action === "step") void handleStep();
      else if (action === "step_back") void handleStepBack();
      else if (action === "toggle_run") toggleRun();
      else if (action === "reset") void handleReset();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleReset, handleStep, handleStepBack, toggleRun]);

  const handleModeChange = async (mode: ExecutionMode) => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    stopRun();
    setBottomTab("execution");
    const next = await simApi.configure(sid, { mode });
    setSimState(next);
  };

  const handleExampleChange = async (nextId: string) => {
    setExampleId(nextId);
    const ex = await simApi.getExampleSource(nextId, sourceLanguage);
    setSourceCode(ex.source);
    setArch(ex.arch);
    setLinkMode(ex.link_mode);
    setSourceTab("source");
    await handleCompile({
      source: ex.source,
      lang: ex.language,
      arch: ex.arch,
      linkMode: ex.link_mode,
      exampleId: nextId,
    });
  };

  const handleLanguageChange = async (nextLang: SourceLanguage) => {
    setSourceLanguage(nextLang);
    try {
      const ex = await simApi.getExampleSource(exampleId, nextLang);
      setSourceCode(ex.source);
      setArch(ex.arch);
      setLinkMode(ex.link_mode);
      await handleCompile({
        source: ex.source,
        lang: nextLang,
        arch: ex.arch,
        linkMode: ex.link_mode,
      });
    } catch {
      // Keep user's custom buffer
    }
  };

  const handleExportTrace = async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    const data = await simApi.exportTrace(sid);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rv32-trace-${simState?.mode ?? "single"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShareUrl = async () => {
    const params = new URLSearchParams();
    params.set("example", exampleId);
    params.set("lang", sourceLanguage);
    if (simState?.mode) params.set("mode", simState.mode);
    if (sourceCode.length <= 2000) params.set("code", encodeURIComponent(sourceCode));
    const shareUrl = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareFeedback("Copied");
      setTimeout(() => setShareFeedback(null), 1600);
    } catch {
      setShareFeedback("Ready");
      setTimeout(() => setShareFeedback(null), 1600);
    }
  };

  const activeMode = simState?.mode ?? "single";
  const statusTone = simState?.status_tone ?? "info";
  const executionTabLabel =
    activeMode === "pipe" ? "Pipeline" : activeMode === "multi" ? "Multi-Cycle" : "Decode";
  const bpCount = simState?.breakpoints.length ?? 0;

  return (
    <div className={styles.shell}>
      <header>
        {/* Tier 1: arXiv-style solid RISC-V Navy masthead */}
        <div className={styles.masthead}>
          <div className={styles.brand}>
            <img src="/riscv-logo.webp" alt="RISC-V logo" className={styles.logo} />
            <h1 className={styles.title}>RV32 Simulator</h1>
          </div>
          <span className={styles.isaTag}>{arch}</span>
          <div className={styles.spacer} />
          <nav className={styles.mastheadLinks} aria-label="Utilities">
            <button
              type="button"
              className={`${styles.mastLink} ${drawerOpen ? styles.mastLinkActive : ""}`}
              data-testid="sim-terminal"
              aria-label="Open hardware and terminal drawer"
              onClick={() => {
                setDrawerTab("terminal");
                setDrawerOpen(true);
              }}
            >
              [Terminal / I/O]
            </button>
            <button
              type="button"
              className={styles.mastLink}
              onClick={() => void handleExportTrace()}
              data-testid="sim-export"
            >
              [Trace JSON]
            </button>
            <button
              type="button"
              className={styles.mastLink}
              onClick={() => void handleShareUrl()}
              data-testid="sim-share"
            >
              [{shareFeedback ?? "Share"}]
            </button>
            <button
              type="button"
              className={styles.mastLink}
              onClick={toggleTheme}
              data-testid="sim-theme"
            >
              [{theme === "dark" ? "Light" : "Dark"}]
            </button>
          </nav>
        </div>

        {/* Tier 2: Classic tactile workstation toolbar */}
        <div className={styles.toolbar}>
          <div className={styles.modeGroup} role="group" aria-label="Execution mode" data-testid="sim-mode">
            {(
              [
                ["single", "Single-Cycle"],
                ["multi", "Multi-Cycle"],
                ["pipe", "Pipeline"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                data-testid={`mode-${val}`}
                className={`${styles.modeBtn} ${activeMode === val ? styles.modeBtnActive : ""}`}
                onClick={() => void handleModeChange(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <span className={styles.sep} aria-hidden="true" />

          <button
            type="button"
            className={styles.btn}
            data-testid="sim-compile"
            disabled={compiling}
            onClick={() => void handleCompile()}
          >
            {compiling ? "Compiling..." : "Compile"}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            data-testid="sim-step"
            onClick={() => void handleStep()}
          >
            Step
          </button>
          <button
            type="button"
            className={styles.btn}
            data-testid="sim-step-back"
            disabled={!simState?.can_step_back}
            onClick={() => void handleStepBack()}
          >
            Back
          </button>
          {!running ? (
            <button
              type="button"
              className={styles.btn}
              data-testid="sim-run"
              onClick={startRun}
            >
              Run
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnDanger}`}
              data-testid="sim-stop"
              onClick={stopRun}
            >
              Stop
            </button>
          )}
          <button
            type="button"
            className={styles.btn}
            data-testid="sim-reset"
            onClick={() => void handleReset()}
          >
            Reset
          </button>

          <span className={styles.sep} aria-hidden="true" />

          <select
            id="sim-run-speed"
            name="run_speed"
            aria-label="Run speed"
            className={styles.select}
            value={speedMs}
            onChange={(e) => setSpeedMs(Number(e.target.value))}
          >
            {SPEED_OPTIONS.map((ms) => (
              <option key={ms} value={ms}>
                {ms} ms
              </option>
            ))}
          </select>
        </div>
      </header>

      <main className={styles.workspace}>
        {/* Left: Source & Linker */}
        <section className={styles.pane} aria-label="Source editor">
          <div className={styles.paneBar}>
            <div className={styles.tabStrip}>
              <button
                type="button"
                className={`${styles.tabBtn} ${sourceTab === "source" ? styles.tabBtnActive : ""}`}
                onClick={() => setSourceTab("source")}
              >
                Source
              </button>
              <button
                type="button"
                className={`${styles.tabBtn} ${sourceTab === "linker" ? styles.tabBtnActive : ""}`}
                onClick={() => setSourceTab("linker")}
              >
                Linker (.ld)
              </button>
            </div>
          </div>

          <div className={styles.buildStrip}>
            <select
              id="sim-example"
              name="example_id"
              aria-label="Example program"
              data-testid="sim-example"
              className={`${styles.select} ${styles.selectBare}`}
              style={{ flex: "1 1 130px" }}
              value={exampleId}
              onChange={(e) => void handleExampleChange(e.target.value)}
            >
              {(catalog?.examples ?? []).map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.label}
                </option>
              ))}
            </select>
            <select
              id="sim-language"
              name="source_language"
              aria-label="Source language"
              data-testid="sim-language"
              className={`${styles.select} ${styles.selectBare}`}
              value={sourceLanguage}
              onChange={(e) => void handleLanguageChange(e.target.value as SourceLanguage)}
            >
              <option value="c">C</option>
              <option value="assembly">ASM</option>
            </select>
            <select
              id="sim-arch"
              name="arch"
              aria-label="ISA extensions"
              className={`${styles.select} ${styles.selectBare}`}
              style={{ maxWidth: 100 }}
              value={arch}
              onChange={(e) => setArch(e.target.value)}
            >
              {(catalog?.arch_options ?? []).map((opt) => (
                <option key={opt.march} value={opt.march}>
                  {opt.label.split(" ")[0]}
                </option>
              ))}
            </select>
            <select
              id="sim-link-mode"
              name="link_mode"
              aria-label="Linking mode"
              className={`${styles.select} ${styles.selectBare}`}
              value={linkMode}
              onChange={(e) => setLinkMode(e.target.value as LinkMode)}
            >
              <option value="no_linker">No ld</option>
              <option value="linker">With ld</option>
            </select>
          </div>

          {sourceTab === "source" ? (
            <CodeEditor
              value={sourceCode}
              onChange={setSourceCode}
              language={sourceLanguage}
              theme={theme}
              diagnostics={simState?.diagnostics ?? []}
            />
          ) : (
            <CodeEditor
              value={linkerScript}
              onChange={setLinkerScript}
              language="c"
              theme={theme}
              ariaLabel="Linker script editor"
            />
          )}

          {(simState?.diagnostics.length ?? 0) > 0 && (
            <div className={styles.diagBanner} role="alert" data-testid="compile-diagnostics">
              {simState!.diagnostics.map((d, idx) => (
                <div key={idx}>
                  {d.file}:{d.line}:{d.column} [{d.severity}] {d.message}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Center: Top Disassembly + Bottom Folder-Tabbed Machine Inspector */}
        <div className={styles.centerSplit}>
          <section className={`${styles.subPane} ${styles.subPaneTop}`} aria-label="Program disassembly">
            <div className={styles.paneBar}>
              <h2 className={styles.paneTitle}>Disassembly</h2>
              <div className={styles.spacer} />
              <span className={styles.paneMeta}>{bpCount > 0 ? `${bpCount} bp` : ""}</span>
            </div>
            <DisassemblyPanel
              rows={simState?.disassembly.rows ?? []}
              activePc={simState?.disassembly.active_pc ?? 0}
              breakpoints={simState?.breakpoints ?? []}
              onToggleBreakpoint={(addr) => {
                const sid = sessionIdRef.current;
                if (!sid) return;
                void simApi.toggleBreakpoint(sid, addr).then(setSimState);
              }}
            />
          </section>

          <section className={styles.subPane} aria-label="Machine inspector">
            <div className={styles.paneBar}>
              <div className={styles.tabStrip} role="tablist" aria-label="Inspector views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === "execution"}
                  className={`${styles.tabBtn} ${bottomTab === "execution" ? styles.tabBtnActive : ""}`}
                  onClick={() => setBottomTab("execution")}
                >
                  {executionTabLabel}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === "memory"}
                  className={`${styles.tabBtn} ${bottomTab === "memory" ? styles.tabBtnActive : ""}`}
                  onClick={() => setBottomTab("memory")}
                >
                  Memory
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === "cache"}
                  className={`${styles.tabBtn} ${bottomTab === "cache" ? styles.tabBtnActive : ""}`}
                  onClick={() => setBottomTab("cache")}
                >
                  Cache
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bottomTab === "profiler"}
                  className={`${styles.tabBtn} ${bottomTab === "profiler" ? styles.tabBtnActive : ""}`}
                  onClick={() => setBottomTab("profiler")}
                >
                  Profile
                </button>
              </div>
            </div>

            {simState && bottomTab === "execution" && (
              <div className={styles.panelBody}>
                {activeMode === "pipe" ? (
                  <>
                    <DatapathDiagram
                      pipeline={simState.pipeline}
                      forwardingEnabled={simState.config.forwarding}
                      predictors={catalog?.branch_predictors ?? []}
                      onChangeForwarding={(enabled) => {
                        const sid = sessionIdRef.current;
                        if (!sid) return;
                        void simApi.configure(sid, { forwarding: enabled }).then(setSimState);
                      }}
                      onChangePredictor={(mode) => {
                        const sid = sessionIdRef.current;
                        if (!sid) return;
                        void simApi.configure(sid, { branch_predict: mode }).then(setSimState);
                      }}
                    />
                    <PipelineGantt
                      trace={simState.pipeline.trace_window}
                      totalCycles={simState.pipeline.total_trace_cycles}
                    />
                    <DecodeBitfield decode={simState.decode} />
                  </>
                ) : activeMode === "multi" ? (
                  <>
                    <MultiCycleTrack mc={simState.multicycle} />
                    <DecodeBitfield decode={simState.decode} />
                  </>
                ) : (
                  <DecodeBitfield decode={simState.decode} />
                )}
              </div>
            )}

            {simState && (bottomTab === "memory" || bottomTab === "cache") && (
              <MemoryCachePanel
                state={simState}
                activeView={bottomTab}
                onMemoryNavigate={(opts) => {
                  const sid = sessionIdRef.current;
                  if (!sid) return;
                  void simApi.updateMemoryView(sid, opts).then(setSimState);
                }}
                onCacheViewChange={(opts) => {
                  const sid = sessionIdRef.current;
                  if (!sid) return;
                  void simApi.updateCacheView(sid, opts).then(setSimState);
                }}
                onCacheConfigChange={(payload) => {
                  const sid = sessionIdRef.current;
                  if (!sid) return;
                  void simApi.configure(sid, payload).then(setSimState);
                }}
              />
            )}

            {simState && bottomTab === "profiler" && (
              <div className={styles.panelBody}>
                <ProfilerPanel profile={simState.profile} />
              </div>
            )}
          </section>
        </div>

        {/* Right: Registers / CSRs */}
        <RegistersPanel
          registers={simState?.registers ?? []}
          csrs={simState?.csrs ?? []}
          watchpoints={simState?.watchpoints ?? []}
          onToggleRegisterWatch={(regIdx, active) => {
            const sid = sessionIdRef.current;
            if (!sid) return;
            void simApi
              .updateWatchpoint(sid, "register", regIdx, active ? "add" : "remove")
              .then(setSimState);
          }}
        />
      </main>

      {simState && (
        <HardwareDrawer
          open={drawerOpen}
          initialTab={drawerTab}
          theme={theme}
          terminalOutput={simState.terminal.output}
          waitingForInput={simState.terminal.waiting_for_input}
          peripherals={simState.peripherals}
          traps={simState.traps}
          onClose={() => setDrawerOpen(false)}
          onSendInput={(text) => {
            const sid = sessionIdRef.current;
            if (!sid) return;
            void simApi.sendTerminalInput(sid, text).then(setSimState);
          }}
          onSetSwitches={(value) => {
            const sid = sessionIdRef.current;
            if (!sid) return;
            void simApi.setSwitches(sid, value).then(setSimState);
          }}
          onTriggerInterrupt={(kind) => {
            const sid = sessionIdRef.current;
            if (!sid) return;
            void simApi.triggerInterrupt(sid, kind).then(setSimState);
          }}
        />
      )}

      <footer className={styles.bottomBar} role="status" aria-live="polite">
        <span
          className={`${styles.statusDot} ${
            statusTone === "warn"
              ? styles.statusDotWarn
              : statusTone === "error"
                ? styles.statusDotError
                : ""
          }`}
          aria-hidden="true"
        />
        <span className={styles.statusText} data-testid="sim-status" id="sim-status">
          {simState?.status ?? "Ready"}
        </span>
        <span className={styles.sep} aria-hidden="true" />
        <span className={`${styles.telemetry} ${styles.telemetryPrimary}`}>
          <span className={styles.telemetryLabel}>pc</span>
          {hex32(simState?.pc ?? 0)}
        </span>
        <span className={styles.telemetry}>
          <span className={styles.telemetryLabel}>cyc</span>
          {simState?.cycle ?? 0}
        </span>
        <span className={styles.telemetry}>
          <span className={styles.telemetryLabel}>mtime</span>
          {simState?.mtime ?? 0}/{simState?.mtimecmp ?? 0}
        </span>
        <div className={styles.spacer} />
        <span className={styles.keycapHints} aria-hidden="true">
          <span className={styles.keycapPair}>
            <kbd className={styles.keycap}>Ctrl+↵</kbd>
            <span>Step</span>
          </span>
          <span className={styles.keycapPair}>
            <kbd className={styles.keycap}>Ctrl+⇧+B</kbd>
            <span>Back</span>
          </span>
          <span className={styles.keycapPair}>
            <kbd className={styles.keycap}>Ctrl+⇧+↵</kbd>
            <span>Run</span>
          </span>
        </span>
      </footer>
    </div>
  );
}
