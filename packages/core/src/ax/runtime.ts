import type {
  BatchRunReport,
  BatchStep,
  BatchStepResult,
  ModelHashes,
  ReceiptCheckEntry,
  RequestTraceReport,
  VerificationReceipt,
} from '@nextrush/types';
import type { Application } from '../application';
import { buildApplicationModel } from './model';
import { doctor, explain } from './queries';

const OVERRIDES_MARKER = Symbol.for('nextrush.ax.overridesUsed');
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'proxy-authorization']);

export interface AppOverrides {
  readonly headers?: Readonly<Record<string, string>>;
}

export interface TraceOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly maxBytes?: number;
}

export interface SnapshotOptions {
  readonly probeGet?: boolean;
  readonly maxProbes?: number;
}

export interface SnapshotReport {
  readonly model: ReturnType<typeof buildApplicationModel>;
  readonly doctor: ReturnType<typeof doctor>;
  readonly probes?: readonly { readonly path: string; readonly status: number }[];
}

export interface ReceiptOptions {
  readonly gitCommit?: string;
  readonly dirtyWorktree?: boolean;
  readonly baseHashes?: ModelHashes;
}

function isOverridesUsed(app: Application): boolean {
  return (app as unknown as Partial<Record<symbol, unknown>>)[OVERRIDES_MARKER] === true;
}

function getOverrideHeaders(app: Application): Readonly<Record<string, string>> | undefined {
  return (app as unknown as { __axOverrideHeaders?: Readonly<Record<string, string>> }).__axOverrideHeaders;
}

export function withOverrides(app: Application, overrides: AppOverrides = {}): Application {
  return new Proxy(app, {
    get(target, prop, receiver) {
      if (prop === OVERRIDES_MARKER) return true;
      if (prop === '__axOverrideHeaders') return overrides.headers;
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function isSensitiveHeader(name: string): boolean {
  return SENSITIVE_HEADERS.has(name.toLowerCase());
}

function redactHeaders(headers: Headers): { redacted: Record<string, string>; secretsRedacted: boolean } {
  const redacted: Record<string, string> = {};
  let secretsRedacted = false;
  for (const [key, value] of headers) {
    if (isSensitiveHeader(key)) {
      redacted[key] = '[REDACTED]';
      secretsRedacted = true;
    } else {
      redacted[key] = value;
    }
  }
  return { redacted, secretsRedacted };
}

function parseBody(raw: string, contentType: string | null): unknown {
  if (contentType?.includes('application/json') === true) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export async function trace(
  app: Application,
  pathOrUrl: string,
  opts: TraceOptions = {},
): Promise<RequestTraceReport> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const maxBytes = opts.maxBytes ?? 16_384;
  const overridesUsed = isOverridesUsed(app);
  const overrideHeaders = getOverrideHeaders(app);
  const reqHeaders = new Headers({ ...(overrideHeaders ?? {}), ...(opts.headers ?? {}) });
  const reqSecretsRedacted = Array.from(reqHeaders.keys()).some(isSensitiveHeader);

  let bodyInit: string | undefined;
  if (opts.body !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof opts.body === 'string') {
      bodyInit = opts.body;
    } else {
      bodyInit = JSON.stringify(opts.body);
      if (!reqHeaders.has('content-type')) reqHeaders.set('content-type', 'application/json');
    }
  }

  const start = performance.now();
  const res = await app.request(pathOrUrl, { method, headers: reqHeaders, body: bodyInit });
  const ttfbMs = Math.max(0, performance.now() - start);
  const contentType = res.headers.get('content-type');
  const streaming = Boolean(
    contentType && (contentType.includes('text/event-stream') || contentType.includes('application/x-ndjson')),
  );

  const rawText = await res.text();
  const originalBytes = new TextEncoder().encode(rawText).byteLength;
  const truncated = originalBytes > maxBytes;
  const boundedText = truncated ? rawText.slice(0, maxBytes) : rawText;
  const body = parseBody(boundedText, contentType);
  const eventsCaptured = streaming ? boundedText.split('\n').filter((l) => l.trim().length > 0).length : undefined;

  const { redacted: headers, secretsRedacted: resSecretsRedacted } = redactHeaders(res.headers);
  const bareTarget = pathOrUrl.startsWith('http') ? new URL(pathOrUrl).pathname : (pathOrUrl.split('?')[0] ?? '');
  const path = bareTarget.length > 0 ? bareTarget : '/';

  let attribution: RequestTraceReport['attribution'];
  if (res.status === 400) {
    attribution = {
      category: 'VALIDATION_400',
      fix: 'Inspect the 400 response body and fix invalid request parameters or payload fields.',
    };
  } else if (res.status === 401 || res.status === 403) {
    attribution = {
      category: 'AUTH_401_403',
      fix: res.status === 401 ? 'Provide valid authentication credentials.' : 'Ensure the caller has permission for this route.',
    };
  } else if (res.status === 404 || res.status === 405) {
    const exp = explain(app, method, path);
    attribution = {
      category: 'ROUTING_404_405',
      explain: exp,
      ...(exp.fix !== undefined ? { fix: exp.fix } : {}),
    };
  } else if (res.status >= 500) {
    attribution = {
      category: 'SERVER_5XX',
      fix: 'Check the server logs or traceId for the underlying unhandled exception.',
    };
  }

  return {
    schema: 'nextrush.trace.v1',
    method,
    path,
    status: res.status,
    headers,
    body,
    truncated,
    ...(truncated ? { originalBytes } : {}),
    streaming,
    ...(streaming ? { ttfbMs, eventsCaptured } : {}),
    overridesUsed,
    secretsRedacted: reqSecretsRedacted || resSecretsRedacted,
    hops: [],
    logs: [],
    ...(attribution !== undefined ? { attribution } : {}),
  };
}

function formatVar(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  return JSON.stringify(value);
}

function interpolate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => formatVar(vars[key]));
}

function readPath(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export async function batch(app: Application, steps: readonly BatchStep[]): Promise<BatchRunReport> {
  const overridesUsed = isOverridesUsed(app);
  const vars: Record<string, unknown> = {};
  const results: BatchStepResult[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const method = (step.method ?? 'GET').toUpperCase();
    const path = interpolate(step.path, vars);
    const headers: Record<string, string> = {};
    if (step.headers) {
      for (const [k, v] of Object.entries(step.headers)) {
        headers[k] = interpolate(v, vars);
      }
    }

    const report = await trace(app, path, { method, headers, body: step.body });
    const diffs: string[] = [];

    if (step.expect?.status !== undefined && report.status !== step.expect.status) {
      diffs.push(`status: expected ${String(step.expect.status)}, got ${String(report.status)}`);
    }
    if (step.expect?.headers) {
      for (const [k, expectedVal] of Object.entries(step.expect.headers)) {
        const actual = report.headers[k.toLowerCase()] ?? report.headers[k];
        if (actual !== expectedVal) {
          diffs.push(`header ${k}: expected "${expectedVal}", got "${String(actual)}"`);
        }
      }
    }
    if (step.expect?.body !== undefined) {
      const expStr = JSON.stringify(step.expect.body);
      const actStr = JSON.stringify(report.body);
      if (expStr !== actStr) {
        diffs.push(`body: expected ${expStr}, got ${actStr}`);
      }
    }

    let saved: Record<string, unknown> | undefined;
    if (step.save) {
      saved = {};
      for (const [varName, expr] of Object.entries(step.save)) {
        const val = readPath(report.body, expr);
        vars[varName] = val;
        saved[varName] = val;
      }
    }

    results.push({
      index: i,
      method,
      path,
      pass: diffs.length === 0,
      status: report.status,
      body: report.body,
      truncated: report.truncated,
      diffs,
      ...(saved !== undefined ? { saved } : {}),
    });
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  return {
    schema: 'nextrush.batch.v1',
    ok: failed === 0,
    overridesUsed,
    summary: { total: results.length, passed, failed },
    steps: results,
  };
}

export async function snapshot(app: Application, opts: SnapshotOptions = {}): Promise<SnapshotReport> {
  const model = buildApplicationModel(app);
  const doc = doctor(app);
  if (opts.probeGet !== true) {
    return { model, doctor: doc };
  }
  const maxProbes = opts.maxProbes ?? 20;
  const staticGets = model.routes
    .filter((r) => r.method === 'GET' && !r.path.includes(':') && !r.path.includes('*'))
    .slice(0, maxProbes);
  const probes: { path: string; status: number }[] = [];
  for (const r of staticGets) {
    const res = await app.request(r.path, { method: 'GET' });
    probes.push({ path: r.path, status: res.status });
  }
  return { model, doctor: doc, probes };
}

export function createReceipt(
  app: Application,
  checks: readonly ReceiptCheckEntry[],
  opts: ReceiptOptions = {},
): VerificationReceipt {
  const model = buildApplicationModel(app);
  let pass = 0;
  let fail = 0;
  let notRun = 0;
  let skipped = 0;
  for (const c of checks) {
    if (c.status === 'PASS') pass++;
    else if (c.status === 'FAIL') fail++;
    else if (c.status === 'NOT_RUN') notRun++;
    else skipped++;
  }

  return {
    schema: 'nextrush.receipt.v1',
    ok: fail === 0,
    capturedAt: new Date().toISOString(),
    ...(opts.gitCommit !== undefined ? { gitCommit: opts.gitCommit } : {}),
    ...(opts.dirtyWorktree !== undefined ? { dirtyWorktree: opts.dirtyWorktree } : {}),
    overridesUsed: isOverridesUsed(app),
    hashes: model.hashes,
    ...(opts.baseHashes !== undefined ? { baseHashes: opts.baseHashes } : {}),
    summary: { pass, fail, notRun, skipped },
    checks: [...checks],
  };
}
