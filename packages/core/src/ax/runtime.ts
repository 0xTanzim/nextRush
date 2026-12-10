import { createUniversalFetchHandler, type WebStreamRunners } from '@nextrush/runtime';
import type {
  BatchRunReport,
  BatchStep,
  BatchStepResult,
  Context,
  Middleware,
  ModelHashes,
  ReceiptCheckEntry,
  RequestTraceReport,
  TraceHop,
  VerificationReceipt,
} from '@nextrush/types';
import type { Application } from '../application';
import { handleApplicationError, type ApplicationPipelineState } from '../application-pipeline';
import { composeTracedPipeline } from '../middleware-trace';
import { buildApplicationModel } from './model';
import { CookieJar } from './cookie-jar';
import { doctor, explain } from './queries';

const OVERRIDES_MARKER = Symbol.for('nextrush.ax.overridesUsed');
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'proxy-authorization']);
const SENSITIVE_HEADER_RE = /(secret|token|password|api[-_]?key|auth|cookie|session)/i;

export interface AppOverrides {
  readonly headers?: Readonly<Record<string, string>>;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly di?: Readonly<Record<string, unknown>>;
}

export interface TraceOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly maxBytes?: number;
  readonly maxBodyBytes?: number;
  readonly showSecrets?: boolean;
  readonly maxEvents?: number;
  readonly timeoutMs?: number;
}

export interface BatchOptions {
  readonly cookies?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
  readonly compact?: boolean;
  readonly baseUrl?: string;
}

export interface SnapshotOptions {
  readonly probeGet?: boolean;
  readonly maxProbes?: number;
}

export interface SnapshotStarterStub {
  readonly method: string;
  readonly path: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly schema?: unknown;
}

export interface SnapshotReport {
  readonly model: ReturnType<typeof buildApplicationModel>;
  readonly doctor: ReturnType<typeof doctor>;
  readonly probes?: readonly { readonly path: string; readonly status: number }[];
  readonly starterStubs?: readonly SnapshotStarterStub[];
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

function getOverrideState(app: Application): Readonly<Record<string, unknown>> | undefined {
  return (app as unknown as { __axOverrideState?: Readonly<Record<string, unknown>> }).__axOverrideState;
}

function getOverrideDi(app: Application): Readonly<Record<string, unknown>> | undefined {
  return (app as unknown as { __axOverrideDi?: Readonly<Record<string, unknown>> }).__axOverrideDi;
}

function wrapContainerWithDiOverrides(container: unknown, di: Readonly<Record<string, unknown>>): unknown {
  if (container === null || typeof container !== 'object') return container;
  return new Proxy(container as Record<string | symbol, unknown>, {
    get(target, prop, receiver) {
      if (prop === 'resolve' || prop === 'get') {
        const orig = Reflect.get(target, prop, receiver);
        return (token: unknown, ...rest: unknown[]) => {
          const key = typeof token === 'string' ? token : typeof token === 'function' ? token.name : undefined;
          if (key !== undefined && Object.prototype.hasOwnProperty.call(di, key)) {
            return di[key];
          }
          return typeof orig === 'function' ? (orig as (...a: unknown[]) => unknown).apply(target, [token, ...rest]) : undefined;
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

export function withOverrides(app: Application, overrides: AppOverrides = {}): Application {
  return new Proxy(app, {
    get(target, prop, receiver) {
      if (prop === OVERRIDES_MARKER) return true;
      if (prop === '__axOverrideHeaders') return overrides.headers;
      if (prop === '__axOverrideState') return overrides.state;
      if (prop === '__axOverrideDi') return overrides.di;
      if (prop === 'container' && overrides.di !== undefined) {
        return wrapContainerWithDiOverrides(Reflect.get(target, prop, receiver), overrides.di);
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_HEADERS.has(lower) || SENSITIVE_HEADER_RE.test(lower);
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

let cachedStreamRunners: Promise<WebStreamRunners> | undefined;

function loadTraceStreams(): Promise<WebStreamRunners> {
  cachedStreamRunners ??= import('@nextrush/stream').then((m) => ({
    runTextStream: m.runTextStream,
    runSSEStream: m.runSSEStream,
    runNDJSONStream: m.runNDJSONStream,
  }));
  return cachedStreamRunners;
}

async function readBoundedBody(
  res: Response,
  maxBytes: number,
): Promise<{ readonly text: string; readonly truncated: boolean; readonly originalBytes?: number }> {
  const limit = Math.max(0, maxBytes);
  const body = res.body;
  if (body === null) {
    return { text: '', truncated: false };
  }
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const readRes = await reader.read();
      if (readRes.done) break;
      const value: Uint8Array = readRes.value;
      if (value.byteLength === 0) continue;
      if (total + value.byteLength > limit) {
        const remaining = limit - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const text = decoder.decode(combined, { stream: truncated });
  const contentLength = res.headers.get('content-length');
  const parsedLen = contentLength !== null ? Number(contentLength) : Number.NaN;
  const originalBytes = Number.isFinite(parsedLen) && parsedLen >= total ? parsedLen : truncated ? total + 1 : total;
  return { text, truncated, ...(truncated ? { originalBytes } : {}) };
}

async function executeTracedRequest(
  app: Application,
  pathOrUrl: string,
  init: RequestInit,
  hops: TraceHop[],
): Promise<Response> {
  const appInternal = app as unknown as ApplicationPipelineState & {
    ready?: () => Promise<unknown>;
    middlewareStack?: Middleware[];
  };
  if (typeof appInternal.ready === 'function') {
    await appInternal.ready();
  }
  if (!Array.isArray(appInternal.middlewareStack)) {
    return await app.request(pathOrUrl, init);
  }

  const url =
    pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
      ? pathOrUrl
      : new URL(pathOrUrl, 'http://localhost').href;
  const req = new Request(url, init);

  const stack = appInternal.middlewareStack;
  const warnDoubleResponse = !appInternal.isProduction;
  const entrySlots = new Map<number, number>();
  const orderedHops: (TraceHop | undefined)[] = [];
  const composed = composeTracedPipeline(stack, warnDoubleResponse, false, {
    onStageStart: (index) => {
      entrySlots.set(index, orderedHops.length);
      orderedHops.push(undefined);
    },
    onStageEnd: (hop) => {
      const slot = entrySlots.get(hop.index);
      if (slot !== undefined) {
        orderedHops[slot] = hop;
      } else {
        orderedHops.push(hop);
      }
    },
  });
  const overrideState = getOverrideState(app);
  const overrideDi = getOverrideDi(app);
  const tracedCallback = (ctx: Context): Promise<void> => {
    if (overrideState !== undefined) {
      Object.assign(ctx.state as Record<string, unknown>, overrideState);
    }
    if (overrideDi !== undefined) {
      const stateRec = ctx.state as Record<string, unknown>;
      stateRec.__axDiOverrides = overrideDi;
    }
    return composed(ctx).then(undefined, (err: unknown) => handleApplicationError(appInternal, err, ctx));
  };

  const target = Object.create(app, {
    callback: { value: () => tracedCallback, configurable: true },
    ready: { value: () => Promise.resolve(app), configurable: true },
  }) as unknown;
  const fetchOptions = appInternal.options.fetch;
  const handler = createUniversalFetchHandler(
    target as never,
    fetchOptions?.streamRunners !== undefined
      ? fetchOptions
      : { ...fetchOptions, streamRunners: loadTraceStreams },
  );
  const res = await handler(req);
  for (const hop of orderedHops) {
    if (hop !== undefined) hops.push(hop);
  }
  return res;
}

export async function trace(
  app: Application,
  pathOrUrl: string,
  opts: TraceOptions = {},
): Promise<RequestTraceReport> {
  const { report } = await traceInternal(app, pathOrUrl, opts);
  return report;
}

async function traceInternal(
  app: Application,
  pathOrUrl: string,
  opts: TraceOptions = {},
): Promise<{ readonly report: RequestTraceReport; readonly rawHeaders: Headers }> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const maxBytes = opts.maxBodyBytes ?? opts.maxBytes ?? 16_384;
  const showSecrets = opts.showSecrets === true;
  const overridesUsed = isOverridesUsed(app);
  const overrideHeaders = getOverrideHeaders(app);
  const reqHeaders = new Headers({ ...(overrideHeaders ?? {}), ...(opts.headers ?? {}) });
  const reqSecretsRedacted = !showSecrets && Array.from(reqHeaders.keys()).some(isSensitiveHeader);

  let bodyInit: string | undefined;
  if (opts.body !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof opts.body === 'string') {
      bodyInit = opts.body;
    } else {
      bodyInit = JSON.stringify(opts.body);
      if (!reqHeaders.has('content-type')) reqHeaders.set('content-type', 'application/json');
    }
  }

  const hops: TraceHop[] = [];
  const start = performance.now();
  const controller = opts.timeoutMs !== undefined && opts.timeoutMs > 0 ? new AbortController() : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let res: Response;
  let bounded: { readonly text: string; readonly truncated: boolean; readonly originalBytes?: number };
  let ttfbMs = 0;
  try {
    const execPromise = executeTracedRequest(
      app,
      pathOrUrl,
      { method, headers: reqHeaders, body: bodyInit, ...(controller !== undefined ? { signal: controller.signal } : {}) },
      hops,
    );
    if (controller !== undefined && opts.timeoutMs !== undefined) {
      const timeoutError = new Error(`Trace timed out after ${String(opts.timeoutMs)}ms`);
      timeoutError.name = 'TimeoutError';
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort(timeoutError);
          reject(timeoutError);
        }, opts.timeoutMs);
      });
      execPromise.catch(() => undefined);
      res = await Promise.race([execPromise, timeoutPromise]);
      ttfbMs = Math.max(0, performance.now() - start);
      const bodyPromise = readBoundedBody(res, maxBytes);
      bodyPromise.catch(() => undefined);
      try {
        bounded = await Promise.race([bodyPromise, timeoutPromise]);
      } catch (err) {
        if (res.body && !res.body.locked) {
          void res.body.cancel().catch(() => undefined);
        }
        throw err;
      }
    } else {
      res = await execPromise;
      ttfbMs = Math.max(0, performance.now() - start);
      bounded = await readBoundedBody(res, maxBytes);
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const contentType = res.headers.get('content-type');
  const streaming = Boolean(
    contentType && (contentType.includes('text/event-stream') || contentType.includes('application/x-ndjson')),
  );

  let boundedText = bounded.text;
  let truncated = bounded.truncated;
  const originalBytes = bounded.originalBytes;
  let eventsCaptured: number | undefined;
  if (streaming) {
    const lines = boundedText.split('\n').filter((l) => l.trim().length > 0);
    if (opts.maxEvents !== undefined && opts.maxEvents > 0 && lines.length > opts.maxEvents) {
      boundedText = lines.slice(0, opts.maxEvents).join('\n');
      eventsCaptured = opts.maxEvents;
      truncated = true;
    } else {
      eventsCaptured = lines.length;
    }
  }
  const body = parseBody(boundedText, contentType);

  let headers: Record<string, string>;
  let resSecretsRedacted = false;
  if (showSecrets) {
    headers = {};
    for (const [key, value] of res.headers) headers[key] = value;
  } else {
    const red = redactHeaders(res.headers);
    headers = red.redacted;
    resSecretsRedacted = red.secretsRedacted;
  }
  const bareTarget =
    pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
      ? new URL(pathOrUrl).pathname
      : (pathOrUrl.split('?')[0] ?? '');
  const path = bareTarget.length > 0 ? bareTarget : '/';

  let attribution: RequestTraceReport['attribution'];
  if (res.status === 400 || res.status === 422) {
    const model = buildApplicationModel(app);
    const exp = explain(app, method, path);
    const matchedRoute = exp.matchedRoute
      ? model.routes.find((r) => r.path === exp.matchedRoute?.pattern && (r.method === method || r.method === '*'))
      : undefined;
    attribution = {
      category: 'VALIDATION_400',
      ...(matchedRoute?.schemas !== undefined ? { expectedSchema: matchedRoute.schemas } : {}),
      fix: 'Inspect the 400/422 response body and fix invalid request parameters or payload fields.',
    };
  } else if (res.status === 401 || res.status === 403) {
    const culpritHop = [...hops].reverse().find((h) => !h.calledNext && (h.responded || h.statusAfter === res.status));
    attribution = {
      category: 'AUTH_401_403',
      ...(culpritHop !== undefined ? { culprit: culpritHop.name } : {}),
      ...(culpritHop?.origin !== undefined ? { origin: culpritHop.origin } : {}),
      fix:
        res.status === 401
          ? `Provide valid authentication credentials${culpritHop ? ` (blocked by ${culpritHop.name})` : ''}.`
          : `Ensure the caller has permission for this route${culpritHop ? ` (blocked by ${culpritHop.name})` : ''}.`,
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
    rawHeaders: res.headers,
    report: {
      schema: 'nextrush.trace.v1',
      method,
      path,
      status: res.status,
      headers,
      body,
      truncated,
      ...(truncated && originalBytes !== undefined ? { originalBytes } : {}),
      streaming,
      ...(streaming ? { ttfbMs, eventsCaptured } : {}),
      overridesUsed,
      secretsRedacted: reqSecretsRedacted || resSecretsRedacted,
      hops,
      logs: [],
      ...(attribution !== undefined ? { attribution } : {}),
    },
  };
}

function formatVar(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  return JSON.stringify(value);
}

function interpolate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? formatVar(vars[key]) : '',
  );
}

function readPath(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function interpolateValue(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === 'string') return interpolate(value, vars);
  if (Array.isArray(value)) return value.map((item) => interpolateValue(item, vars));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateValue(v, vars);
    }
    return out;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(value).sort();
    const entries: string[] = [];
    for (const k of keys) {
      const v = rec[k];
      if (v === undefined) continue;
      entries.push(`${JSON.stringify(k)}:${canonicalJson(v)}`);
    }
    return `{${entries.join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

export async function batch(
  app: Application,
  steps: readonly BatchStep[],
  opts: BatchOptions = {},
): Promise<BatchRunReport> {
  const overridesUsed = isOverridesUsed(app);
  const useCookies = opts.cookies !== false;
  const baseUrl = opts.baseUrl ?? 'http://localhost';
  const jar = useCookies ? new CookieJar() : undefined;
  const vars: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const results: BatchStepResult[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === undefined) continue;
    const method = (step.method ?? 'GET').toUpperCase();
    const path = interpolate(step.path, vars);
    const reqUrl =
      path.startsWith('http://') || path.startsWith('https://') ? new URL(path) : new URL(path, baseUrl);
    const headers: Record<string, string> = {};
    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        headers[k.toLowerCase()] = interpolate(v, vars);
      }
    }
    let explicitCookie: string | undefined = headers.cookie;
    if (step.headers) {
      for (const [k, v] of Object.entries(step.headers)) {
        const lower = k.toLowerCase();
        const interpolated = interpolate(v, vars);
        headers[lower] = interpolated;
        if (lower === 'cookie') explicitCookie = interpolated;
      }
    }
    if (jar !== undefined) {
      const mergedCookie = jar.buildCookieHeader(reqUrl, explicitCookie);
      if (mergedCookie !== undefined) {
        headers.cookie = mergedCookie;
      }
    }
    const body = step.body !== undefined ? interpolateValue(step.body, vars) : undefined;

    const { report, rawHeaders } = await traceInternal(app, path, { method, headers, body });
    if (jar !== undefined) {
      jar.ingestHeaders(rawHeaders, reqUrl);
    }

    const diffs: string[] = [];
    if (step.expect === undefined) {
      if (report.status < 200 || report.status >= 400) {
        diffs.push(`status: expected 2xx/3xx, got ${String(report.status)}`);
      }
    } else {
      if (step.expect.status !== undefined && report.status !== step.expect.status) {
        diffs.push(`status: expected ${String(step.expect.status)}, got ${String(report.status)}`);
      }
      if (step.expect.headers) {
        for (const [k, expectedVal] of Object.entries(step.expect.headers)) {
          const actual = report.headers[k.toLowerCase()] ?? report.headers[k];
          if (actual !== expectedVal) {
            diffs.push(`header ${k}: expected "${expectedVal}", got "${String(actual)}"`);
          }
        }
      }
      if (step.expect.body !== undefined) {
        const expStr = canonicalJson(step.expect.body);
        const actStr = canonicalJson(report.body);
        if (expStr !== actStr) {
          diffs.push(`body: expected ${expStr}, got ${actStr}`);
        }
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
    steps: opts.compact === true ? results.filter((r) => !r.pass) : results,
  };
}

export async function snapshot(app: Application, opts: SnapshotOptions = {}): Promise<SnapshotReport> {
  const model = buildApplicationModel(app);
  const doc = doctor(app);
  const starterStubs: SnapshotStarterStub[] = model.routes
    .filter((r) => r.method === 'POST' || r.method === 'PUT' || r.method === 'PATCH')
    .map((r) => ({
      method: r.method,
      path: r.path,
      body: {},
      ...(r.schemas !== undefined ? { schema: r.schemas } : {}),
    }));
  if (opts.probeGet !== true) {
    return { model, doctor: doc, ...(starterStubs.length > 0 ? { starterStubs } : {}) };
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
  return { model, doctor: doc, probes, ...(starterStubs.length > 0 ? { starterStubs } : {}) };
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
