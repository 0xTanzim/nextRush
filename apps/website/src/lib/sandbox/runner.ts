import {
  SANDBOX_BLOCKED_IMPORTS,
  SANDBOX_MAX_LOGS,
  type SandboxErrorEnvelope,
  type SandboxLogEntry,
  type SandboxRequest,
  type SandboxRunResult,
  type SandboxTraceEvent,
  type SandboxXRayFinding,
  type SandboxXRaySnapshot,
} from './contracts';

export interface SandboxAxLike {
  inspectCompiledIR?(app: unknown): unknown;
  doctor?(app: unknown): Promise<unknown> | unknown;
  explain?(app: unknown, method: string, path: string): Promise<unknown> | unknown;
}

export interface BlockedImportViolation {
  readonly specifier: string;
  readonly reason: string;
  readonly fix: string;
}

const IMPORT_SPECIFIER_RE =
  /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

export function checkBlockedImports(source: string): readonly BlockedImportViolation[] {
  const violations: BlockedImportViolation[] = [];
  const seen = new Set<string>();
  IMPORT_SPECIFIER_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = IMPORT_SPECIFIER_RE.exec(source)) !== null) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (!specifier || seen.has(specifier)) continue;

    for (const rule of SANDBOX_BLOCKED_IMPORTS) {
      if (specifier === rule.prefix || specifier.startsWith(rule.prefix)) {
        seen.add(specifier);
        violations.push({ specifier, reason: rule.reason, fix: rule.fix });
        break;
      }
    }
  }

  return violations;
}

export function createSandboxFetchGuard(): typeof globalThis.fetch {
  return async (input: RequestInfo | URL): Promise<Response> => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    throw new Error(
      `SANDBOX_NETWORK_BLOCKED: Outbound fetch to "${target}" is disabled inside the browser playground.`,
    );
  };
}

export interface SandboxAppLike {
  fetch?(request: Request): Response | Promise<Response>;
  ready?(): Promise<unknown> | unknown;
  setTelemetryObserver?(observer: {
    onRequestStart(ctx: unknown, startNs: number): unknown;
    onRouteMatched?(token: unknown, routeId: number, routePattern: string, methodId: number): void;
    onStageStart?(token: unknown, stage: string, name: string): unknown;
    onStageEnd?(token: unknown, stageToken: unknown, error?: unknown): void;
    onRequestEnd(
      token: unknown,
      statusCode: number,
      reqBytes: number,
      resBytes: number,
      aborted: boolean,
      error?: unknown,
    ): void;
  }): unknown;
}

export type ToFetchHandlerFn = (app: SandboxAppLike) => (request: Request) => Promise<Response> | Response;

export function buildSandboxRequest(req: SandboxRequest): Request {
  const normalizedPath = req.path.startsWith('/') ? req.path : `/${req.path}`;
  const url = `https://playground.nextrush.local${normalizedPath}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(key, value);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined && req.body.length > 0;
  if (hasBody && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? req.body : undefined,
  });
}

function parseErrorEnvelope(
  body: string,
  status: number,
  contentType: string,
  production: boolean,
): SandboxErrorEnvelope | undefined {
  if (status < 400 || !contentType.includes('application/json')) return undefined;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const errObj =
      parsed && typeof parsed.error === 'object' && parsed.error !== null
        ? (parsed.error as Record<string, unknown>)
        : parsed;
    if (!errObj || (typeof errObj.code !== 'string' && typeof errObj.message !== 'string')) {
      return undefined;
    }
    const envelope: SandboxErrorEnvelope = {
      version: typeof parsed.schema === 'string' ? parsed.schema : undefined,
      status,
      code: typeof errObj.code === 'string' ? errObj.code : `HTTP_${status}`,
      message: typeof errObj.message === 'string' ? errObj.message : 'Request failed',
      fix: !production && typeof errObj.fix === 'string' ? errObj.fix : undefined,
      hint: !production && typeof errObj.hint === 'string' ? errObj.hint : undefined,
      docs: typeof errObj.docs === 'string' ? errObj.docs : undefined,
      traceId: typeof parsed.traceId === 'string' ? parsed.traceId : undefined,
    };
    return envelope;
  } catch {
    return undefined;
  }
}

async function collectXRaySnapshot(
  ax: SandboxAxLike | undefined,
  app: SandboxAppLike,
  request: SandboxRequest,
  status: number,
): Promise<SandboxXRaySnapshot | undefined> {
  if (!ax) return undefined;
  try {
    const ir = typeof ax.inspectCompiledIR === 'function'
      ? (ax.inspectCompiledIR(app) as Record<string, unknown> | undefined)
      : undefined;
    const rawRoutes = Array.isArray(ir?.routes) ? (ir.routes as Record<string, unknown>[]) : [];
    const routes = rawRoutes.slice(0, 40).map((route) => {
      const stages = Array.isArray(route.stages) ? route.stages : [];
      const skipped = Array.isArray(route.skippedOptimizations)
        ? (route.skippedOptimizations as Record<string, unknown>[])
            .map((item) => (typeof item.code === 'string' ? item.code : ''))
            .filter(Boolean)
        : [];
      return {
        method: typeof route.method === 'string' ? route.method : 'GET',
        path: typeof route.pattern === 'string' ? route.pattern : typeof route.path === 'string' ? route.path : '/',
        stageCount: stages.length,
        executionTier: typeof route.executionTier === 'string' ? route.executionTier : undefined,
        autoHead: route.autoHead === true,
        skippedOptimizations: skipped.length > 0 ? skipped : undefined,
      };
    });

    const doctorFindings: SandboxXRayFinding[] = [];
    if (typeof ax.doctor === 'function') {
      const doc = (await ax.doctor(app)) as Record<string, unknown> | undefined;
      const checks = Array.isArray(doc?.checks) ? (doc.checks as Record<string, unknown>[]) : [];
      for (const check of checks.slice(0, 20)) {
        const sev = check.severity;
        const severity: SandboxXRayFinding['severity'] =
          sev === 'error' ? 'error' : sev === 'warning' || sev === 'warn' ? 'warn' : 'info';
        doctorFindings.push({
          severity,
          code: typeof check.code === 'string' ? check.code : 'DOCTOR_CHECK',
          message: typeof check.message === 'string' ? check.message : 'Diagnostic check',
          fix: typeof check.fix === 'string' ? check.fix : undefined,
        });
      }
    }

    const securityFindings: SandboxXRayFinding[] = [];
    for (const r of rawRoutes) {
      const deopts = Array.isArray(r.skippedOptimizations)
        ? (r.skippedOptimizations as Record<string, unknown>[])
        : [];
      for (const d of deopts) {
        if (d.risk === 'security' && typeof d.code === 'string') {
          securityFindings.push({
            severity: 'warn',
            code: d.code,
            message: typeof d.reason === 'string' ? d.reason : 'Security optimization skipped',
            fix: typeof d.fix === 'string' ? d.fix : undefined,
          });
        }
      }
    }

    let explainSummary: string | undefined;
    if (status === 404 && typeof ax.explain === 'function') {
      const exp = (await ax.explain(app, request.method, request.path)) as Record<string, unknown> | undefined;
      if (typeof exp?.reason === 'string') {
        explainSummary = exp.reason;
      } else if (typeof exp?.summary === 'string') {
        explainSummary = exp.summary;
      } else if (typeof exp?.outcome === 'string') {
        explainSummary = `Explain outcome: ${exp.outcome}`;
      }
    }

    return {
      schemaVersion: typeof ir?.irSchemaVersion === 'number' ? ir.irSchemaVersion : undefined,
      planHash: typeof ir?.planHash === 'string' ? ir.planHash : undefined,
      routeCount: typeof ir?.routeCount === 'number' ? ir.routeCount : routes.length,
      routes,
      securityFindings,
      doctorFindings,
      explainSummary,
    };
  } catch {
    return undefined;
  }
}

export interface ExecuteSandboxAppOptions {
  readonly app: SandboxAppLike;
  readonly request: SandboxRequest;
  readonly toFetchHandler?: ToFetchHandlerFn;
  readonly ax?: SandboxAxLike;
  readonly production?: boolean;
  readonly logs?: readonly SandboxLogEntry[];
}

export async function executeSandboxApp({
  app,
  request,
  toFetchHandler,
  ax,
  production = false,
  logs = [],
}: ExecuteSandboxAppOptions): Promise<SandboxRunResult> {
  const startedAt = performance.now();
  const traceEvents: SandboxTraceEvent[] = [];
  let nextEventId = 1;
  let activeDepth = 0;
  let matchedRoute: string | undefined;

  if (typeof app.setTelemetryObserver === 'function') {
    try {
      app.setTelemetryObserver({
        onRequestStart() {
          const startMs = Math.max(0, performance.now() - startedAt);
          traceEvents.push({
            id: nextEventId++,
            stage: 'request',
            name: `${request.method} ${request.path}`,
            depth: 0,
            startMs: Number(startMs.toFixed(3)),
            durationMs: 0,
            outcome: 'ok',
          });
          return { startMs };
        },
        onRouteMatched(_token, _routeId, routePattern) {
          matchedRoute = routePattern;
          traceEvents.push({
            id: nextEventId++,
            stage: 'router',
            name: `match ${routePattern}`,
            depth: 1,
            startMs: Number(Math.max(0, performance.now() - startedAt).toFixed(3)),
            durationMs: 0,
            outcome: 'ok',
          });
        },
        onStageStart(_token, stage, name) {
          const depth = activeDepth + 1;
          activeDepth += 1;
          return {
            id: nextEventId++,
            stage: String(stage),
            name: String(name || stage),
            depth,
            startMs: Math.max(0, performance.now() - startedAt),
          };
        },
        onStageEnd(_token, stageToken, error) {
          activeDepth = Math.max(0, activeDepth - 1);
          const st = stageToken as
            | { id: number; stage: string; name: string; depth: number; startMs: number }
            | undefined;
          if (!st) return;
          const durationMs = Math.max(0, performance.now() - startedAt - st.startMs);
          traceEvents.push({
            id: st.id,
            stage: st.stage,
            name: st.name,
            depth: st.depth,
            startMs: Number(st.startMs.toFixed(3)),
            durationMs: Number(durationMs.toFixed(3)),
            outcome: error ? 'error' : 'ok',
          });
        },
        onRequestEnd(token, statusCode, _reqBytes, _resBytes, aborted, error) {
          const tok = token as { startMs?: number } | undefined;
          const reqStart = typeof tok?.startMs === 'number' ? tok.startMs : 0;
          const now = Math.max(0, performance.now() - startedAt);
          traceEvents.push({
            id: nextEventId++,
            stage: 'response',
            name: `HTTP ${statusCode}`,
            depth: 0,
            startMs: Number(now.toFixed(3)),
            durationMs: Number(Math.max(0, now - reqStart).toFixed(3)),
            outcome: error || aborted ? 'error' : statusCode >= 400 ? 'short-circuit' : 'ok',
          });
        },
      });
    } catch (err) {
      const code = typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
      if (code !== 'TELEMETRY_ALREADY_SEALED') throw err;
    }
  }

  try {
    if (typeof app.ready === 'function') {
      await app.ready();
    }
    const webRequest = buildSandboxRequest(request);
    const handler =
      typeof toFetchHandler === 'function'
        ? toFetchHandler(app)
        : typeof app.fetch === 'function'
          ? (req: Request) => app.fetch!(req)
          : null;
    if (!handler) {
      throw new Error('Sandbox app cannot be invoked: pass `toFetchHandler` from nextrush/fetch or provide `app.fetch`.');
    }
    const response = await handler(webRequest);
    const body = await response.text();
    const durationMs = Number(Math.max(0, performance.now() - startedAt).toFixed(3));
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const contentType = headers['content-type'] ?? '';
    const orderedTrace = [...traceEvents].sort((a, b) => a.id - b.id);
    const errorEnvelope = parseErrorEnvelope(body, response.status, contentType, production);
    const xray = await collectXRaySnapshot(ax, app, request, response.status);

    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers,
      body,
      contentType,
      durationMs,
      matchedRoute,
      traceEvents: orderedTrace,
      errorEnvelope,
      xray,
      logs: logs.slice(0, SANDBOX_MAX_LOGS),
    };
  } catch (err) {
    const durationMs = Number(Math.max(0, performance.now() - startedAt).toFixed(3));
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'SANDBOX_RUNTIME_ERROR', message }, null, 2),
      contentType: 'application/json',
      durationMs,
      matchedRoute,
      traceEvents: [...traceEvents].sort((a, b) => a.id - b.id),
      logs: logs.slice(0, SANDBOX_MAX_LOGS),
      runtimeError: message,
    };
  }
}

export function createLogCapture(startedAt = performance.now()): {
  readonly logs: SandboxLogEntry[];
  readonly push: (level: SandboxLogEntry['level'], args: readonly unknown[]) => void;
} {
  const logs: SandboxLogEntry[] = [];
  const push = (level: SandboxLogEntry['level'], args: readonly unknown[]) => {
    if (logs.length >= SANDBOX_MAX_LOGS) return;
    const message = args
      .map((arg) => {
        if (typeof arg === 'string') return arg;
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      })
      .join(' ');
    logs.push({
      level,
      message,
      timestampMs: Number(Math.max(0, performance.now() - startedAt).toFixed(3)),
    });
  };
  return { logs, push };
}
