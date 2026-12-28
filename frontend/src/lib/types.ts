export type ExecutionMode = "single" | "multi" | "pipe";
export type SourceLanguage = "c" | "assembly";
export type LinkMode = "no_linker" | "linker";
export type ThemeMode = "dark" | "light";

export interface ExampleMeta {
  id: string;
  label: string;
  arch: string;
  link_mode: LinkMode;
}

export interface ArchOption {
  label: string;
  march: string;
}

export interface CatalogPayload {
  default_example_id: string;
  default_linker_script: string;
  arch_options: ArchOption[];
  branch_predictors: string[];
  examples: ExampleMeta[];
}

export interface ExampleSourcePayload {
  id: string;
  label: string;
  language: SourceLanguage;
  arch: string;
  link_mode: LinkMode;
  source: string;
}

export interface DisasmRow {
  kind: "symbol" | "inst" | "raw";
  addr: number | null;
  label: string | null;
  mnemonic: string | null;
  operands: string | null;
  source_line: number | null;
}

export interface RegisterEntry {
  idx: number;
  abi: string;
  value: number;
  changed: boolean;
}

export interface CsrEntry {
  addr: number;
  name: string;
  value: number;
  changed: boolean;
}

export interface MemoryByte {
  addr: number;
  val: number;
  changed: boolean;
  is_pc: boolean;
}

export interface MemoryRow {
  addr: number;
  is_pc_row: boolean;
  bytes: MemoryByte[];
  ascii: string;
}

export interface CacheGeom {
  total_size: number;
  block_size: number;
  ways: number;
  num_sets: number;
  policy: "fifo" | "lru";
  write_policy: "write_through" | "write_back";
}

export interface CacheStatsBlock {
  total_accesses: number;
  total_hits: number;
  total_misses: number;
  hit_rate: number;
  read_hits: number;
  read_misses: number;
  write_hits: number;
  write_misses: number;
  evictions: number;
  writebacks: number;
  write_policy: string;
}

export interface CacheLineEntry {
  set: number;
  way: number;
  valid: boolean;
  dirty: boolean;
  tag: number;
  block_addr: number;
  words: number[];
  is_last: boolean;
  is_lookup: boolean;
}

export interface CacheAccessDetail {
  address: number;
  tag: number;
  index: number;
  word_offset: number;
  byte_offset: number;
  way: number;
  hit: boolean;
  bits: {
    tag: string;
    index: string;
    word_offset: string;
    byte_offset: string;
  };
}

export interface DecodeField {
  lsb: number;
  msb: number;
  bits: number;
  value: string;
  label: string;
  role: "opcode" | "register" | "immediate" | "control" | "invalid" | "unused";
}

export interface DecodeState {
  state: "instruction" | "not_started" | "trap" | "interrupt";
  message?: string;
  mnemonic?: string;
  family?: string;
  pc?: number;
  raw?: number;
  width_bits?: number;
  compressed?: boolean;
  invalid?: boolean;
  assembly?: string;
  meaning?: string;
  expanded?: string | null;
  detail?: string | null;
  fields: DecodeField[];
}

export interface ForwardEvent {
  src_stage: "EX/MEM" | "MEM/WB";
  dst_operand: "rs1" | "rs2";
  reg: number;
  value: number;
  producer_fetch_id: number | null;
}

export interface PipelineLatch {
  bubble: boolean;
  fetch_id: number | null;
  pc: number;
  mnemonic: string | null;
}

export interface TraceSlot {
  fetch_id: number;
  pc: number;
  mnemonic: string;
}

export interface PipelineTraceEntry {
  cycle: number;
  slots: {
    "IF/ID": TraceSlot | null;
    "ID/EX": TraceSlot | null;
    "EX/MEM": TraceSlot | null;
    "MEM/WB": TraceSlot | null;
  };
  stall: boolean;
  hazard_stall_stage: string | null;
  cache_stall: {
    stage: string;
    index: number;
    total: number;
    slot: TraceSlot | null;
  } | null;
  flush: boolean;
  retired: number | null;
  forwarding: ForwardEvent[];
  stall_reason: string | null;
  flush_reason: string | null;
}

export interface PipelineState {
  fetch_pc: number | null;
  latches: {
    "IF/ID": PipelineLatch;
    "ID/EX": PipelineLatch;
    "EX/MEM": PipelineLatch;
    "MEM/WB": PipelineLatch;
  };
  drained: boolean;
  draining: boolean;
  mcycle: number;
  minstret: number;
  stalls: number;
  flushes: number;
  predictor_mode: string;
  branch_prediction: {
    total: number;
    predicted_taken: number;
    predicted_not_taken: number;
    correct: number;
    incorrect: number;
    accuracy: number;
  };
  last_forwarding: ForwardEvent[];
  last_stall_reason: string | null;
  last_flush_reason: string | null;
  trace_window: PipelineTraceEntry[];
  total_trace_cycles: number;
}

export interface MultiCycleState {
  active: boolean;
  pc: number | null;
  mnemonic: string | null;
  stages: string[];
  active_idx: number;
  inst_size: number;
  stall_info: [string, number] | null;
  mcycle: number;
  minstret: number;
  cpi: number;
}

export interface ProfileStats {
  total_retired: number;
  compressed_count: number;
  compressed_pct: number;
  instruction_mix: Record<string, number>;
  cpi_breakdown: {
    mcycle: number;
    minstret: number;
    cpi: number;
    ipc: number;
    ideal_cycles: number;
    load_use_stalls: number;
    raw_stalls: number;
    csr_stalls: number;
    icache_stalls: number;
    dcache_stalls: number;
    input_stalls: number;
    total_stalls: number;
    total_flushes: number;
    flush_causes: Record<string, number>;
  };
  cache_amat: {
    icache_amat: number;
    dcache_amat: number;
  };
  hotspots: Array<{
    pc: number;
    symbol: string | null;
    mnemonic: string;
    count: number;
  }>;
}

export interface TrapEntry {
  cycle: number;
  kind: string;
  cause: number;
  cause_name: string;
  mepc: number;
  mtval: number;
  mtvec: number;
  halted: boolean;
  priority: number;
}

export interface CompileDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning" | "note";
  message: string;
}

export interface BreakpointEntry {
  addr: number;
  condition: string | null;
}

export interface WatchpointEntry {
  kind: "register" | "memory";
  target: number;
  size: number;
}

export interface PeripheralsState {
  led_bar: number;
  switches: number;
  matrix_dim: number;
  matrix_rgb565: number[];
  matrix_hex: string[];
}

export interface SimulatorState {
  session_id: string;
  mode: ExecutionMode;
  status: string;
  status_tone: "ok" | "info" | "warn" | "error";
  program_ready: boolean;
  halted: boolean;
  waiting_for_input: boolean;
  can_step_back: boolean;
  undo_depth: number;
  pc: number;
  cycle: number;
  mcycle: number;
  minstret: number;
  mtime: number;
  mtimecmp: number;
  config: {
    example_id: string;
    source_language: SourceLanguage;
    arch: string;
    link_mode: LinkMode;
    forwarding: boolean;
    branch_predict: string;
    icache_miss_stall: number;
    dcache_miss_stall: number;
  };
  disassembly: {
    rows: DisasmRow[];
    active_pc: number;
  };
  registers: RegisterEntry[];
  csrs: CsrEntry[];
  memory: {
    base_addr: number;
    rows: MemoryRow[];
  };
  cache: {
    view: "D" | "I";
    stats: {
      icache: CacheStatsBlock;
      dcache: CacheStatsBlock;
      total_accesses: number;
      total_hits: number;
      total_misses: number;
      hit_rate: number;
    };
    icache_geom: CacheGeom;
    dcache_geom: CacheGeom;
    last_access: CacheAccessDetail | null;
    lookup_set: number;
    page: number;
    total_pages: number;
    lines: CacheLineEntry[];
  };
  decode: DecodeState;
  pipeline: PipelineState;
  multicycle: MultiCycleState;
  profile: ProfileStats;
  traps: TrapEntry[];
  breakpoints: BreakpointEntry[];
  watchpoints: WatchpointEntry[];
  last_debug_stop: Record<string, unknown> | null;
  terminal: {
    output: string;
    waiting_for_input: boolean;
  };
  peripherals: PeripheralsState;
  diagnostics: CompileDiagnostic[];
}
