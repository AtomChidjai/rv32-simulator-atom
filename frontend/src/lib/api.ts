import type {
  CatalogPayload,
  ExampleSourcePayload,
  ExecutionMode,
  LinkMode,
  SimulatorState,
  SourceLanguage,
} from "./types";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE || "").replace(/\/$/, "");

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`API ${response.status}: ${text || response.statusText}`);
  }
  return (await response.json()) as T;
}

export const simApi = {
  getCatalog: () => requestJson<CatalogPayload>("/api/examples"),

  getExampleSource: (exampleId: string, language: SourceLanguage) =>
    requestJson<ExampleSourcePayload>(
      `/api/examples/${encodeURIComponent(exampleId)}?language=${language}`
    ),

  createSession: () => requestJson<SimulatorState>("/api/sessions", { method: "POST" }),

  getState: (sid: string) => requestJson<SimulatorState>(`/api/sessions/${sid}/state`),

  compile: (
    sid: string,
    payload: {
      source: string;
      source_language: SourceLanguage;
      arch?: string;
      link_mode?: LinkMode;
      linker_script?: string;
      example_id?: string;
    }
  ) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/compile`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  step: (sid: string) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/step`, { method: "POST" }),

  stepBack: (sid: string) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/step-back`, { method: "POST" }),

  run: (sid: string, maxSteps = 500) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/run`, {
      method: "POST",
      body: JSON.stringify({ max_steps: maxSteps }),
    }),

  reset: (sid: string) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/reset`, { method: "POST" }),

  configure: (
    sid: string,
    payload: {
      mode?: ExecutionMode;
      forwarding?: boolean;
      branch_predict?: string;
      icache_miss_stall?: number;
      dcache_miss_stall?: number;
      icache?: Partial<{
        total_size: number;
        ways: number;
        block_size: number;
        policy: "fifo" | "lru";
      }>;
      dcache?: Partial<{
        total_size: number;
        ways: number;
        block_size: number;
        policy: "fifo" | "lru";
        write_policy: "write_through" | "write_back";
      }>;
    }
  ) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/config`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleBreakpoint: (sid: string, addr: number, condition?: string) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/breakpoints`, {
      method: "POST",
      body: JSON.stringify({ addr, condition: condition ?? null, action: "toggle" }),
    }),

  updateWatchpoint: (
    sid: string,
    kind: "register" | "memory",
    target: number,
    action: "add" | "remove",
    size = 4
  ) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/watchpoints`, {
      method: "POST",
      body: JSON.stringify({ kind, target, size, action }),
    }),

  updateMemoryView: (
    sid: string,
    payload: { base_addr?: number; follow_pc?: boolean; rows?: number }
  ) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/memory`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCacheView: (
    sid: string,
    payload: { view?: "D" | "I"; page?: number; lookup_addr?: number }
  ) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/cache`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  sendTerminalInput: (sid: string, text: string) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/terminal/input`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),

  setSwitches: (sid: string, value: number) =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/peripherals/switches`, {
      method: "POST",
      body: JSON.stringify({ value }),
    }),

  triggerInterrupt: (sid: string, kind: "external" | "software") =>
    requestJson<SimulatorState>(`/api/sessions/${sid}/interrupts`, {
      method: "POST",
      body: JSON.stringify({ kind }),
    }),

  exportTrace: (sid: string) =>
    requestJson<Record<string, unknown>>(`/api/sessions/${sid}/export/trace`),
};

export function hex32(n: number): string {
  return `0x${(n >>> 0).toString(16).padStart(8, "0")}`;
}

export function hex16(n: number): string {
  return `0x${(n & 0xffff).toString(16).padStart(4, "0")}`;
}
