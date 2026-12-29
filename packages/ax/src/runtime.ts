import { describeThrown, NextRushError } from '@nextrush/errors';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { toFetchHandler } from '@nextrush/runtime/web';
import type { Context, HostInspectionPort, SecurityProfile } from '@nextrush/types';
import type {
  BatchRunReport,
  BatchStep,
  BatchStepResult,
  ModelHashes,
  ReceiptCheckEntry,
  RequestTraceReport,
  TraceHop,
  VerificationReceipt,
} from './types';
import { AX_OVERRIDES_USED_KEY } from './symbols';
import type { Application } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { createAxTracePass, isSensitiveHeader, redactHeaders } from './trace-pass';
import { buildApplicationModel, buildApplicationModelInternal } from './model';
import { CookieJar } from './cookie-jar';
import { doctor, doctorFromBuildResult, explain } from './queries';
import { canonicalJson } from './semantic-projection';

const OVERRIDES_MARKER = AX_OVERRIDES_USED_KEY;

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
  readonly readOnly?: boolean;
  readonly blockMethods?: readonly string[];
  readonly redactPatterns?: readonly (string | RegExp)[];
}

export interface BatchOptions {
  readonly cookies?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
  readonly compact?: boolean;
  readonly baseUrl?: string;
  readonly readOnly?: boolean;
  readonly blockMethods?: readonly string[];
  readonly redactPatterns?: readonly (string | RegExp)[];
}

export interface SnapshotOptions {
  readonly probeGet?: boolean;
  readonly maxProbes?: number;
  readonly profile?: SecurityProfile;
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
          if (key !== undefined && Object.hasOwn(di, key)) {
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

function buildWebRequest(pathOrUrl: string, init?: RequestInit): Request {
  const url =
    pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
      ? pathOrUrl
      : new URL(pathOrUrl, 'http://localhost').href;
  return new Request(url, init);
}

async function readBoundedBody(
  res: Response,
  maxBytes: number,
): Promise<{ readonly text: string; readonly truncated: boolean; readonly originalBytes?: number }> {
  const limit = Number.isFinite(maxBytes) ? Math.max(0, maxBytes) : 16_384;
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
  showSecrets: boolean,
): Promise<Response> {
  const appInternal = app as unknown as {
    ready?: () => Promise<unknown>;
  };
  if (typeof appInternal.ready === 'function') {
    await appInternal.ready();
  }
  const portFn = (app as unknown as Partial<Record<symbol, unknown>>)[HOST_INSPECTION_PORT];
  if (typeof portFn !== 'function') {
    const fallbackHandler = toFetchHandler(app);
    return await fallbackHandler(buildWebRequest(pathOrUrl, init));
  }
  const port = (portFn as () => HostInspectionPort).call(app);
  registerCompiler();

  const req = buildWebRequest(pathOrUrl, init);

  const entrySlots = new Map<number, number>();
  const orderedHops: (TraceHop | undefined)[] = [];
  const compiled = port.compileWithObservers(
    [
      createAxTracePass(
        {
          onStageStart(index) {
            entrySlots.set(index, orderedHops.length);
            orderedHops.push(undefined);
          },
          onStageEnd(hop) {
            const slot = entrySlots.get(hop.index);
            if (slot !== undefined) {
              orderedHops[slot] = hop;
            } else {
              orderedHops.push(hop);
            }
          },
        },
        { showSecrets }
      ),
    ],
    { runnerManagedErrors: true }
  );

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
    return compiled.execute(ctx);
  };

  const target = Object.create(app, {
    callback: { value: () => tracedCallback, configurable: true },
    compileRunnerCallback: { value: () => tracedCallback, configurable: true },
    compile: { value: () => compiled, configurable: true },
    ready: { value: () => Promise.resolve(app), configurable: true },
  }) as unknown;
  const handler = toFetchHandler(target as never);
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

const MUTATING_TRACE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function assertMethodAllowed(method: string, opts: TraceOptions): void {
  if (opts.readOnly === true && MUTATING_TRACE_METHODS.has(method)) {
    throw new NextRushError(
      `Method "${method}" is blocked because trace/batch is running with readOnly: true.`,
      {
        code: 'NR_AX_READONLY_BLOCKED',
        status: 403,
        fix: 'Remove readOnly: true only when intentionally exercising mutating routes.',
      },
    );
  }
  if (opts.blockMethods !== undefined && opts.blockMethods.length > 0) {
    const blocked = opts.blockMethods.some((m) => m.toUpperCase() === method);
    if (blocked) {
      throw new NextRushError(
        `Method "${method}" is blocked by blockMethods policy.`,
        {
          code: 'NR_AX_METHOD_BLOCKED',
          status: 403,
          fix: `Remove "${method}" from blockMethods to allow executing this request.`,
        },
      );
    }
  }
}

function redactStringWithPatterns(
  input: string,
  patterns: readonly (string | RegExp)[],
): { readonly value: string; readonly redacted: boolean } {
  let out = input;
  let redacted = false;
  for (const pat of patterns) {
    if (typeof pat === 'string') {
      if (pat.length > 0 && out.includes(pat)) {
        out = out.replaceAll(pat, '[REDACTED]');
        redacted = true;
      }
    } else {
      const re = pat.global ? new RegExp(pat.source, pat.flags) : new RegExp(pat.source, `${pat.flags}g`);
      if (re.test(out)) {
        re.lastIndex = 0;
        out = out.replace(re, '[REDACTED]');
        redacted = true;
      }
    }
  }
  return { value: out, redacted };
}

function redactBodyPatterns(
  value: unknown,
  patterns: readonly (string | RegExp)[],
  seen = new WeakSet<object>(),
): { readonly value: unknown; readonly redacted: boolean } {
  if (typeof value === 'string') {
    return redactStringWithPatterns(value, patterns);
  }
  if (value === null || typeof value !== 'object') {
    return { value, redacted: false };
  }
  if (seen.has(value)) return { value, redacted: false };
  seen.add(value);
  let redacted = false;
  if (Array.isArray(value)) {
    const out = value.map((item) => {
      const next = redactBodyPatterns(item, patterns, seen);
      if (next.redacted) redacted = true;
      return next.value;
    });
    return { value: out, redacted };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const next = redactBodyPatterns(v, patterns, seen);
    if (next.redacted) redacted = true;
    out[k] = next.value;
  }
  return { value: out, redacted };
}

async function traceInternal(
  app: Application,
  pathOrUrl: string,
  opts: TraceOptions = {},
): Promise<{ readonly report: RequestTraceReport; readonly rawHeaders: Headers }> {
  const method = (opts.method ?? 'GET').toUpperCase();
  assertMethodAllowed(method, opts);
  const rawMaxBytes = opts.maxBodyBytes ?? opts.maxBytes;
  const maxBytes = typeof rawMaxBytes === 'number' && Number.isFinite(rawMaxBytes) ? Math.max(0, rawMaxBytes) : 16_384;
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
      showSecrets,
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
  const rawBody = parseBody(boundedText, contentType);
  let body = rawBody;
  let bodySecretsRedacted = false;
  if (!showSecrets && opts.redactPatterns !== undefined && opts.redactPatterns.length > 0) {
    const red = redactBodyPatterns(rawBody, opts.redactPatterns);
    body = red.value;
    bodySecretsRedacted = red.redacted;
  }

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
  let bareTarget: string;
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    try {
      bareTarget = new URL(pathOrUrl).pathname;
    } catch {
      bareTarget = pathOrUrl.split(/[?#]/, 1)[0] ?? '';
    }
  } else {
    bareTarget = pathOrUrl.split(/[?#]/, 1)[0] ?? '';
  }
  const path = bareTarget.length > 0 ? bareTarget : '/';

  let attribution: RequestTraceReport['attribution'];
  if (res.status === 400 || res.status === 422) {
    const model = buildApplicationModel(app);
    const exp = explain(app, method, path);
    const expRoute = exp.matchedRoute;
    const matchedRoute = expRoute
      ? (model.routes.find(
          (r) =>
            r.path === expRoute.pattern &&
            (r.method === method || r.method === '*') &&
            r.mountPrefix === expRoute.mountPrefix,
        ) ??
        model.routes.find((r) => r.path === expRoute.pattern && (r.method === method || r.method === '*')))
      : undefined;
    attribution = {
      category: 'VALIDATION_400',
      ...(matchedRoute?.schemas !== undefined ? { expectedSchema: matchedRoute.schemas } : {}),
      fix: 'Inspect the 400/422 response body and fix invalid request parameters or payload fields.',
    };
  } else if (res.status === 401 || res.status === 403) {
    const reversed = [...hops].reverse();
    const culpritHop =
      reversed.find((h) => !h.calledNext && (h.responded || h.statusAfter === res.status || h.threw)) ??
      reversed.find((h) => h.threw);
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

  const hopSecretsRedacted =
    !showSecrets &&
    hops.some(
      (h) =>
        Object.keys(h.headersAdded).some(isSensitiveHeader) ||
        Object.keys(h.headersModified).some(isSensitiveHeader),
    );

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
      secretsRedacted: reqSecretsRedacted || resSecretsRedacted || hopSecretsRedacted || bodySecretsRedacted,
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
    Object.hasOwn(vars, key) ? formatVar(vars[key]) : '',
  );
}

function readPath(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const MAX_BATCH_DEPTH = 32;
const MAX_BATCH_STEPS = 500;

function interpolateValue(
  value: unknown,
  vars: Record<string, unknown>,
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === 'string') return interpolate(value, vars);
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_BATCH_DEPTH) {
    throw new NextRushError(`Batch value exceeded maximum nesting depth (${String(MAX_BATCH_DEPTH)})`, {
      code: 'NR_AX_BATCH_DEPTH_EXCEEDED',
      status: 400,
    });
  }
  if (seen.has(value)) {
    throw new NextRushError('Batch value contains a circular reference', {
      code: 'NR_AX_BATCH_CIRCULAR',
      status: 400,
    });
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => interpolateValue(item, vars, seen, depth + 1));
    }
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      Object.defineProperty(out, k, {
        value: interpolateValue(v, vars, seen, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export async function batch(
  app: Application,
  steps: readonly BatchStep[],
  opts: BatchOptions = {},
): Promise<BatchRunReport> {
  if (!Array.isArray(steps)) {
    throw new NextRushError('batch() requires an array of steps', {
      code: 'NR_AX_BATCH_INVALID',
      status: 400,
    });
  }
  if (steps.length > MAX_BATCH_STEPS) {
    throw new NextRushError(
      `batch() supports at most ${String(MAX_BATCH_STEPS)} steps (got ${String(steps.length)})`,
      { code: 'NR_AX_BATCH_TOO_LARGE', status: 400 },
    );
  }
  const overridesUsed = isOverridesUsed(app);
  const useCookies = opts.cookies !== false;
  const baseUrl = opts.baseUrl ?? 'http://localhost';
  const jar = useCookies ? new CookieJar() : undefined;
  const vars: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const results: BatchStepResult[] = [];

  for (let i = 0; i < steps.length; i++) {
    const rawStep: unknown = steps[i];
    if (rawStep === undefined || rawStep === null || typeof rawStep !== 'object') {
      results.push({
        index: i,
        method: 'GET',
        path: '',
        pass: false,
        status: 0,
        body: null,
        truncated: false,
        diffs: ['step: invalid step object'],
      });
      continue;
    }
    const step = rawStep as BatchStep;
    const rawMethod: unknown = step.method;
    const method = (typeof rawMethod === 'string' && rawMethod.length > 0 ? rawMethod : 'GET').toUpperCase();
    const rawPath: unknown = step.path;
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
      results.push({
        index: i,
        method,
        path: '',
        pass: false,
        status: 0,
        body: null,
        truncated: false,
        diffs: ['step.path: must be a non-empty string'],
      });
      continue;
    }

    const path = interpolate(rawPath, vars);
    let reqUrl: URL;
    try {
      reqUrl =
        path.startsWith('http://') || path.startsWith('https://') ? new URL(path) : new URL(path, baseUrl);
    } catch (err) {
      results.push({
        index: i,
        method,
        path,
        pass: false,
        status: 0,
        body: null,
        truncated: false,
        diffs: [`url: invalid request target (${describeThrown(err)})`],
      });
      continue;
    }

    const headers: Record<string, string> = {};
    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        headers[k.toLowerCase()] = interpolate(v, vars);
      }
    }
    let explicitCookie: string | undefined = headers.cookie;
    if (step.headers && typeof step.headers === 'object') {
      for (const [k, v] of Object.entries(step.headers)) {
        const lower = k.toLowerCase();
        const interpolated = interpolate(typeof v === 'string' ? v : String(v), vars);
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

    let body: unknown;
    try {
      body = step.body !== undefined ? interpolateValue(step.body, vars) : undefined;
    } catch (err) {
      results.push({
        index: i,
        method,
        path,
        pass: false,
        status: 0,
        body: null,
        truncated: false,
        diffs: [`body: ${describeThrown(err)}`],
      });
      continue;
    }

    let report: RequestTraceReport;
    let rawHeaders: Headers;
    try {
      const traced = await traceInternal(app, path, {
        method,
        headers,
        body,
        ...(opts.readOnly !== undefined ? { readOnly: opts.readOnly } : {}),
        ...(opts.blockMethods !== undefined ? { blockMethods: opts.blockMethods } : {}),
        ...(opts.redactPatterns !== undefined ? { redactPatterns: opts.redactPatterns } : {}),
      });
      report = traced.report;
      rawHeaders = traced.rawHeaders;
    } catch (err) {
      const codePrefix =
        err instanceof NextRushError && typeof err.code === 'string' && err.code.length > 0
          ? `[${err.code}] `
          : '';
      results.push({
        index: i,
        method,
        path,
        pass: false,
        status: 0,
        body: null,
        truncated: false,
        diffs: [`request: ${codePrefix}${describeThrown(err)}`],
      });
      continue;
    }

    if (jar !== undefined) {
      jar.ingestHeaders(rawHeaders, reqUrl);
    }

    const diffs: string[] = [];
    const rawExpect: unknown = step.expect;
    if (rawExpect === undefined || rawExpect === null || typeof rawExpect !== 'object') {
      if (report.status < 200 || report.status >= 400) {
        diffs.push(`status: expected 2xx/3xx, got ${String(report.status)}`);
      }
    } else {
      const expectObj = rawExpect as NonNullable<BatchStep['expect']>;
      if (expectObj.status !== undefined && report.status !== expectObj.status) {
        diffs.push(`status: expected ${String(expectObj.status)}, got ${String(report.status)}`);
      }
      if (expectObj.headers && typeof expectObj.headers === 'object') {
        for (const [k, expectedVal] of Object.entries(expectObj.headers)) {
          let rawVal: string | null = null;
          let invalidHeader = false;
          try {
            rawVal = rawHeaders.get(k);
          } catch {
            invalidHeader = true;
          }
          if (invalidHeader) {
            diffs.push(`header ${k}: invalid header name`);
            continue;
          }
          const lowerK = k.toLowerCase();
          const headerFallback = Object.hasOwn(report.headers, lowerK)
            ? report.headers[lowerK]
            : Object.hasOwn(report.headers, k)
              ? report.headers[k]
              : undefined;
          const actual: string | undefined = rawVal ?? headerFallback;
          if (actual !== expectedVal) {
            const sensitive = isSensitiveHeader(k);
            const shownActual = sensitive && actual !== undefined ? '[REDACTED]' : String(actual);
            const shownExpected = sensitive ? '[REDACTED]' : expectedVal;
            diffs.push(`header ${k}: expected "${shownExpected}", got "${shownActual}"`);
          }
        }
      }
      if (expectObj.body !== undefined) {
        const expStr = canonicalJson(expectObj.body);
        const actStr = canonicalJson(report.body);
        if (expStr !== actStr) {
          diffs.push(`body: expected ${expStr}, got ${actStr}`);
        }
      }
    }

    let saved: Record<string, unknown> | undefined;
    if (step.save && typeof step.save === 'object') {
      saved = Object.create(null) as Record<string, unknown>;
      for (const [varName, expr] of Object.entries(step.save)) {
        const val = typeof expr === 'string' ? readPath(report.body, expr) : undefined;
        Object.defineProperty(vars, varName, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        Object.defineProperty(saved, varName, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        });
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
  const built = buildApplicationModelInternal(app);
  const model = built.model;
  const doc = doctorFromBuildResult(built, opts.profile !== undefined ? { profile: opts.profile } : undefined);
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
  const probeFetch = toFetchHandler(app);
  for (const r of staticGets) {
    try {
      const res = await probeFetch(buildWebRequest(r.path, { method: 'GET' }));
      probes.push({ path: r.path, status: res.status });
    } catch {
      probes.push({ path: r.path, status: 500 });
    }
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
