"use client";

import { useState } from "react";
import { hex32 } from "@/lib/api";
import type { SimulatorState } from "@/lib/types";
import wbStyles from "./Workbench.module.css";
import vizStyles from "./Visualizers.module.css";
import styles from "./Panels.module.css";

interface MemoryCachePanelProps {
  state: SimulatorState;
  activeView: "memory" | "cache";
  onMemoryNavigate: (opts: { base_addr?: number; follow_pc?: boolean }) => void;
  onCacheViewChange: (opts: { view?: "D" | "I"; page?: number; lookup_addr?: number }) => void;
  onCacheConfigChange: (payload: {
    icache_miss_stall?: number;
    dcache_miss_stall?: number;
    dcache?: {
      total_size?: number;
      block_size?: number;
      ways?: number;
      policy?: "fifo" | "lru";
      write_policy?: "write_through" | "write_back";
    };
    icache?: {
      total_size?: number;
      block_size?: number;
      ways?: number;
      policy?: "fifo" | "lru";
    };
  }) => void;
}

export function MemoryCachePanel({
  state,
  activeView,
  onMemoryNavigate,
  onCacheViewChange,
  onCacheConfigChange,
}: MemoryCachePanelProps) {
  const [addrInput, setAddrInput] = useState("");
  const [cacheLookupInput, setCacheLookupInput] = useState("");
  const [showConfig, setShowConfig] = useState(false);

  const mem = state.memory;
  const cache = state.cache;
  const activeGeom = cache.view === "D" ? cache.dcache_geom : cache.icache_geom;

  const parseHexAddr = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const val = Number.parseInt(trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`, 16);
    if (!Number.isFinite(val) || val < 0 || val > 0xffffffff) return null;
    return val >>> 0;
  };

  if (activeView === "memory") {
    return (
      <div className={wbStyles.panelBody} data-testid="memory-panel">
        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <table className={`${wbStyles.dataTable} ${wbStyles.memTable}`}>
            <thead>
              <tr>
                <th style={{ width: 14 }} />
                <th style={{ textAlign: "right", paddingRight: 6 }}>Addr</th>
                {Array.from({ length: 16 }, (_, i) => (
                  <th key={i} style={{ textAlign: "center" }}>
                    +{i.toString(16).toUpperCase()}
                  </th>
                ))}
                <th style={{ paddingLeft: 6 }}>ASCII</th>
              </tr>
            </thead>
            <tbody>
              {mem.rows.map((row) => (
                <tr
                  key={row.addr}
                  data-pc-row={row.is_pc_row ? "true" : "false"}
                  className={row.is_pc_row ? wbStyles.rowPc : undefined}
                >
                  <td style={{ color: "var(--accent)", textAlign: "center" }}>
                    {row.is_pc_row ? "▸" : ""}
                  </td>
                  <td
                    style={{
                      color: row.is_pc_row ? "var(--accent)" : "var(--fg-secondary)",
                      textAlign: "right",
                      paddingRight: 6,
                    }}
                  >
                    {(row.addr >>> 0).toString(16).padStart(8, "0")}
                  </td>
                  {row.bytes.map((b) => (
                    <td
                      key={b.addr}
                      style={{ textAlign: "center" }}
                      className={
                        b.changed
                          ? styles.memCellChanged
                          : b.is_pc
                            ? styles.memCellPc
                            : b.val === 0
                              ? wbStyles.valMuted
                              : undefined
                      }
                    >
                      {b.val.toString(16).padStart(2, "0")}
                    </td>
                  ))}
                  <td style={{ color: "var(--fg-dim)", paddingLeft: 6 }}>{row.ascii}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className={styles.memFooter}>
          <button
            type="button"
            className={wbStyles.btn}
            onClick={() => onMemoryNavigate({ base_addr: Math.max(0, mem.base_addr - 128) })}
          >
            Prev
          </button>
          <span className={wbStyles.paneMeta}>
            {hex32(mem.base_addr)}–{hex32((mem.base_addr + 127) >>> 0)}
          </span>
          <button
            type="button"
            className={wbStyles.btn}
            onClick={() =>
              onMemoryNavigate({ base_addr: Math.min(0xffffff80, mem.base_addr + 128) })
            }
          >
            Next
          </button>
          <button
            type="button"
            className={wbStyles.btn}
            onClick={() => onMemoryNavigate({ follow_pc: true })}
          >
            PC
          </button>
          <div className={wbStyles.spacer} />
          <input
            id="mem-goto-addr"
            name="mem_goto_addr"
            type="text"
            placeholder="0x addr"
            aria-label="Jump to memory address"
            className={wbStyles.input}
            style={{ width: 92 }}
            value={addrInput}
            onChange={(e) => setAddrInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const parsed = parseHexAddr(addrInput);
                if (parsed !== null) onMemoryNavigate({ base_addr: parsed });
              }
            }}
          />
          <button
            type="button"
            className={wbStyles.btn}
            onClick={() => {
              const parsed = parseHexAddr(addrInput);
              if (parsed !== null) onMemoryNavigate({ base_addr: parsed });
            }}
          >
            Go
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={wbStyles.panelBody} data-testid="cache-panel">
      <div className={styles.subBar}>
        <div className={wbStyles.segmented}>
          <button
            type="button"
            className={`${wbStyles.segBtn} ${cache.view === "D" ? wbStyles.segBtnActive : ""}`}
            onClick={() => onCacheViewChange({ view: "D" })}
          >
            D-Cache
          </button>
          <button
            type="button"
            className={`${wbStyles.segBtn} ${cache.view === "I" ? wbStyles.segBtnActive : ""}`}
            onClick={() => onCacheViewChange({ view: "I" })}
          >
            I-Cache
          </button>
        </div>
        <span className={wbStyles.paneMeta}>
          {activeGeom.total_size / 1024}KB · {activeGeom.ways}w · {activeGeom.block_size}B ·{" "}
          {activeGeom.policy.toUpperCase()} · {activeGeom.write_policy.replace("_", "-")}
        </span>
        <div className={wbStyles.spacer} />
        <button
          type="button"
          className={wbStyles.btn}
          onClick={() => setShowConfig((v) => !v)}
        >
          {showConfig ? "Done" : "Config"}
        </button>
      </div>

      {showConfig && (
        <div className={vizStyles.block} style={{ background: "var(--bg)" }}>
          <div className={wbStyles.controlsRow}>
            <select
              id="cache-size"
              name="cache_size"
              aria-label="Cache size"
              className={wbStyles.select}
              value={activeGeom.total_size}
              onChange={(e) => {
                const sz = Number(e.target.value);
                onCacheConfigChange(
                  cache.view === "D" ? { dcache: { total_size: sz } } : { icache: { total_size: sz } }
                );
              }}
            >
              {[1024, 4096, 8192, 16384, 32768, 65536].map((sz) => (
                <option key={sz} value={sz}>
                  {sz / 1024} KB
                </option>
              ))}
            </select>
            <select
              id="cache-ways"
              name="cache_ways"
              aria-label="Cache ways"
              className={wbStyles.select}
              value={activeGeom.ways}
              onChange={(e) => {
                const ways = Number(e.target.value);
                onCacheConfigChange(
                  cache.view === "D" ? { dcache: { ways } } : { icache: { ways } }
                );
              }}
            >
              {[1, 2, 4, 8].map((w) => (
                <option key={w} value={w}>
                  {w}-way
                </option>
              ))}
            </select>
            <select
              id="cache-policy"
              name="cache_policy"
              aria-label="Replacement policy"
              className={wbStyles.select}
              value={activeGeom.policy}
              onChange={(e) => {
                const policy = e.target.value as "fifo" | "lru";
                onCacheConfigChange(
                  cache.view === "D" ? { dcache: { policy } } : { icache: { policy } }
                );
              }}
            >
              <option value="fifo">FIFO</option>
              <option value="lru">LRU</option>
            </select>
            {cache.view === "D" && (
              <select
                id="cache-write-policy"
                name="cache_write_policy"
                aria-label="Write policy"
                data-testid="dcache-write-policy"
                className={wbStyles.select}
                value={cache.dcache_geom.write_policy}
                onChange={(e) =>
                  onCacheConfigChange({
                    dcache: {
                      write_policy: e.target.value as "write_through" | "write_back",
                    },
                  })
                }
              >
                <option value="write_through">Write-Through</option>
                <option value="write_back">Write-Back</option>
              </select>
            )}
            <label htmlFor="icache-miss-stall" className={wbStyles.groupLabel}>
              I-stall
            </label>
            <input
              id="icache-miss-stall"
              name="icache_miss_stall"
              type="number"
              min={0}
              max={100}
              className={wbStyles.input}
              style={{ width: 56 }}
              value={state.config.icache_miss_stall}
              onChange={(e) =>
                onCacheConfigChange({ icache_miss_stall: Number(e.target.value) || 0 })
              }
            />
            <label htmlFor="dcache-miss-stall" className={wbStyles.groupLabel}>
              D-stall
            </label>
            <input
              id="dcache-miss-stall"
              name="dcache_miss_stall"
              type="number"
              min={0}
              max={100}
              className={wbStyles.input}
              style={{ width: 56 }}
              value={state.config.dcache_miss_stall}
              onChange={(e) =>
                onCacheConfigChange({ dcache_miss_stall: Number(e.target.value) || 0 })
              }
            />
          </div>
        </div>
      )}

      <table className={wbStyles.dataTable}>
        <thead>
          <tr>
            <th>Cache</th>
            <th style={{ textAlign: "right" }}>Acc</th>
            <th style={{ textAlign: "right" }}>Hit</th>
            <th style={{ textAlign: "right" }}>Miss</th>
            <th style={{ textAlign: "right" }}>Hit%</th>
            <th style={{ textAlign: "right" }}>WB</th>
            <th style={{ textAlign: "right" }}>AMAT</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={{ color: "var(--fg-secondary)" }}>I-Cache</td>
            <td style={{ textAlign: "right" }}>{cache.stats.icache.total_accesses}</td>
            <td
              style={{
                textAlign: "right",
                color: cache.stats.icache.total_hits > 0 ? "var(--green)" : "var(--fg-dim)",
              }}
            >
              {cache.stats.icache.total_hits}
            </td>
            <td
              style={{
                textAlign: "right",
                color: cache.stats.icache.total_misses > 0 ? "var(--red)" : "var(--fg-dim)",
              }}
            >
              {cache.stats.icache.total_misses}
            </td>
            <td style={{ textAlign: "right" }}>{cache.stats.icache.hit_rate.toFixed(1)}%</td>
            <td style={{ textAlign: "right", color: "var(--fg-dim)" }}>-</td>
            <td style={{ textAlign: "right" }}>{state.profile.cache_amat.icache_amat.toFixed(2)}</td>
          </tr>
          <tr>
            <td style={{ color: "var(--fg-secondary)" }}>D-Cache</td>
            <td style={{ textAlign: "right" }}>{cache.stats.dcache.total_accesses}</td>
            <td
              style={{
                textAlign: "right",
                color: cache.stats.dcache.total_hits > 0 ? "var(--green)" : "var(--fg-dim)",
              }}
            >
              {cache.stats.dcache.total_hits}
            </td>
            <td
              style={{
                textAlign: "right",
                color: cache.stats.dcache.total_misses > 0 ? "var(--red)" : "var(--fg-dim)",
              }}
            >
              {cache.stats.dcache.total_misses}
            </td>
            <td style={{ textAlign: "right" }}>{cache.stats.dcache.hit_rate.toFixed(1)}%</td>
            <td
              style={{
                textAlign: "right",
                color: cache.stats.dcache.writebacks > 0 ? "var(--yellow)" : "var(--fg-dim)",
              }}
            >
              {cache.stats.dcache.writebacks}
            </td>
            <td style={{ textAlign: "right" }}>{state.profile.cache_amat.dcache_amat.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>

      {cache.last_access && (
        <div className={vizStyles.block}>
          <div className={vizStyles.metaRow}>
            <strong>{cache.view}-Cache</strong>
            <span style={{ color: "var(--accent)" }}>{hex32(cache.last_access.address)}</span>
            <strong style={{ color: cache.last_access.hit ? "var(--green)" : "var(--red)" }}>
              {cache.last_access.hit ? "HIT" : "MISS"}
            </strong>
            <span>Set {cache.last_access.index}</span>
            <span>Tag 0x{cache.last_access.tag.toString(16)}</span>
          </div>
          <div className={styles.bitStrip} aria-label="Cache address bit breakdown">
            {cache.last_access.bits.tag.split("").map((b, i) => (
              <span key={`t${i}`} className={styles.bitTag}>
                {b}
              </span>
            ))}
            {cache.last_access.bits.index.split("").map((b, i) => (
              <span key={`i${i}`} className={styles.bitIdx}>
                {b}
              </span>
            ))}
            {cache.last_access.bits.word_offset.split("").map((b, i) => (
              <span key={`w${i}`} className={styles.bitWo}>
                {b}
              </span>
            ))}
            {cache.last_access.bits.byte_offset.split("").map((b, i) => (
              <span key={`b${i}`} className={styles.bitBo}>
                {b}
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ flex: 1, minHeight: 120, overflow: "auto" }}>
        <table className={wbStyles.dataTable}>
          <thead>
            <tr>
              <th style={{ width: 28 }} />
              <th style={{ textAlign: "right" }}>Set</th>
              <th style={{ textAlign: "center" }}>V</th>
              <th style={{ textAlign: "center" }}>D</th>
              <th style={{ textAlign: "right" }}>Tag</th>
              <th>Words</th>
            </tr>
          </thead>
          <tbody>
            {cache.lines.map((line) => (
              <tr
                key={`${line.set}-${line.way}`}
                className={line.is_last ? wbStyles.rowPc : undefined}
              >
                <td>
                  {line.is_last && <span style={{ color: "var(--cyan)", marginRight: 2 }}>A</span>}
                  {line.is_lookup && <span style={{ color: "var(--accent)" }}>L</span>}
                </td>
                <td style={{ textAlign: "right", color: "var(--fg-dim)" }}>
                  {line.set}
                  {activeGeom.ways > 1 ? `.${line.way}` : ""}
                </td>
                <td
                  style={{
                    textAlign: "center",
                    color: line.valid ? "var(--green)" : "var(--fg-dim)",
                  }}
                >
                  {line.valid ? 1 : 0}
                </td>
                <td
                  style={{
                    textAlign: "center",
                    color: line.dirty ? "var(--yellow)" : "var(--fg-dim)",
                  }}
                >
                  {line.dirty ? 1 : 0}
                </td>
                <td style={{ textAlign: "right" }}>0x{line.tag.toString(16).padStart(5, "0")}</td>
                <td>
                  <div className={styles.wordGrid}>
                    {line.words.slice(0, 8).map((w, idx) => (
                      <span key={idx} className={styles.wordCell}>
                        <span style={{ color: "var(--fg-dim)" }}>W{idx}</span>
                        <span style={{ color: w && line.valid ? "var(--fg)" : "var(--fg-dim)" }}>
                          {(w >>> 0).toString(16).padStart(8, "0")}
                        </span>
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.memFooter}>
        <input
          id="cache-lookup-addr"
          name="cache_lookup_addr"
          type="text"
          placeholder="0x lookup"
          aria-label="Lookup cache address"
          className={wbStyles.input}
          style={{ width: 96 }}
          value={cacheLookupInput}
          onChange={(e) => setCacheLookupInput(e.target.value)}
        />
        <button
          type="button"
          className={wbStyles.btn}
          onClick={() => {
            const parsed = parseHexAddr(cacheLookupInput);
            if (parsed !== null) onCacheViewChange({ lookup_addr: parsed });
          }}
        >
          Go
        </button>
        <button
          type="button"
          className={wbStyles.btn}
          onClick={() => onCacheViewChange({ view: "I", lookup_addr: state.pc })}
        >
          PC
        </button>
        <div className={wbStyles.spacer} />
        <button
          type="button"
          className={wbStyles.btn}
          disabled={cache.page <= 0}
          onClick={() => onCacheViewChange({ page: Math.max(0, cache.page - 1) })}
        >
          Prev
        </button>
        <span className={wbStyles.paneMeta}>
          {cache.page + 1}/{cache.total_pages}
        </span>
        <button
          type="button"
          className={wbStyles.btn}
          disabled={cache.page + 1 >= cache.total_pages}
          onClick={() => onCacheViewChange({ page: cache.page + 1 })}
        >
          Next
        </button>
      </div>
    </div>
  );
}
