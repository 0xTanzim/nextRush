export type SandboxTrack = 'functional' | 'class';

export type SandboxHttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'HEAD'
  | 'OPTIONS';

export interface SandboxRequest {
  readonly method: SandboxHttpMethod;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface SandboxProject {
  readonly version: 1;
  readonly track: SandboxTrack;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
  readonly request: SandboxRequest;
}

export interface SandboxTraceEvent {
  readonly id: number;
  readonly stage: string;
  readonly name: string;
  readonly depth: number;
  readonly startMs: number;
  readonly durationMs: number;
  readonly outcome: 'ok' | 'error' | 'short-circuit';
}

export interface SandboxErrorEnvelope {
  readonly version?: string;
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly traceId?: string;
}

export interface SandboxLogEntry {
  readonly level: 'log' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly timestampMs: number;
}

export interface SandboxXRayRoute {
  readonly method: string;
  readonly path: string;
  readonly stageCount: number;
  readonly executionTier?: string;
  readonly autoHead?: boolean;
  readonly skippedOptimizations?: readonly string[];
}

export interface SandboxXRayFinding {
  readonly severity: 'info' | 'warn' | 'error';
  readonly code: string;
  readonly message: string;
  readonly fix?: string;
}

export interface SandboxXRaySnapshot {
  readonly schemaVersion?: number;
  readonly planHash?: string;
  readonly routeCount: number;
  readonly routes: readonly SandboxXRayRoute[];
  readonly securityFindings: readonly SandboxXRayFinding[];
  readonly doctorFindings: readonly SandboxXRayFinding[];
  readonly explainSummary?: string;
}

export interface SandboxRunResult {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly contentType: string;
  readonly durationMs: number;
  readonly matchedRoute?: string;
  readonly traceEvents: readonly SandboxTraceEvent[];
  readonly errorEnvelope?: SandboxErrorEnvelope;
  readonly xray?: SandboxXRaySnapshot;
  readonly logs: readonly SandboxLogEntry[];
  readonly compileError?: string;
  readonly runtimeError?: string;
}

export interface SandboxModuleEntry {
  readonly specifier: string;
  readonly file: string;
  readonly sizeBytes: number;
}

export interface SandboxManifest {
  readonly version: 1;
  readonly generatedAt: string;
  readonly modules: readonly SandboxModuleEntry[];
  readonly portableSourceCount: number;
}

export type WorkerRequestMessage =
  | {
      readonly type: 'run';
      readonly id: number;
      readonly code: string;
      readonly request: SandboxRequest;
      readonly production?: boolean;
    }
  | {
      readonly type: 'reset';
    };

export type WorkerResponseMessage =
  | {
      readonly type: 'result';
      readonly id: number;
      readonly result: SandboxRunResult;
    }
  | {
      readonly type: 'reset-ok';
    };

export const SANDBOX_DEFAULT_TIMEOUT_MS = 3500;
export const SANDBOX_MAX_LOGS = 100;

export const SANDBOX_BLOCKED_IMPORTS: readonly {
  readonly prefix: string;
  readonly reason: string;
  readonly fix: string;
}[] = [
  {
    prefix: 'node:',
    reason: 'Node.js built-in modules are unavailable in the browser Web Worker sandbox.',
    fix: 'Use Web-Standard APIs (crypto.subtle, TextEncoder, Headers, Response) or export to a local project.',
  },
  {
    prefix: 'bun:',
    reason: 'Bun runtime built-in modules are unavailable in the browser Web Worker sandbox.',
    fix: 'Use Web-Standard APIs in the playground, or run locally with Bun.',
  },
  {
    prefix: '@nextrush/adapter-node',
    reason: 'The Node.js HTTP server adapter requires node:http.',
    fix: 'Export `default app` or call `app.fetch(req)` directly in the browser playground.',
  },
  {
    prefix: '@nextrush/adapter-bun',
    reason: 'The Bun adapter requires Bun.serve().',
    fix: 'Export `default app` in the playground; use @nextrush/adapter-bun when running locally.',
  },
  {
    prefix: '@nextrush/adapter-deno',
    reason: 'The Deno adapter requires Deno.serve().',
    fix: 'Export `default app` in the playground; use @nextrush/adapter-deno when running locally.',
  },
  {
    prefix: '@nextrush/compression',
    reason: 'Compression uses node:zlib streams that are not bundled in Tier 1.',
    fix: 'Remove @nextrush/compression in the browser sandbox or run locally.',
  },
  {
    prefix: '@nextrush/form-data/disk',
    reason: 'Disk storage writes to the OS filesystem via node:fs.',
    fix: 'Use in-memory storage inside the browser playground.',
  },
  {
    prefix: '@nextrush/cls',
    reason: 'CLS relies on AsyncLocalStorage from node:async_hooks.',
    fix: 'Pass request-scoped state via ctx.state inside the browser playground.',
  },
];
