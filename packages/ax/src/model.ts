import { describeThrown, safeReadString } from '@nextrush/errors';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  CLASS_CONTAINER_KEY,
  CLASS_INSPECTION_KEY,
  classifySecurityCapabilities,
  DOCTOR_PROVIDER,
  INSPECT_PROVIDER,
  IR_COMPILER_VERSION,
  isTenancyStage,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  SECURITY_OBSERVED_EFFECTS_MASK,
  STAGE_EFFECTS,
  STAGE_EFFECTS_ALL_MASK,
  StageKind,
} from '@nextrush/stage-meta';
import { filterEffectiveStages } from '@nextrush/stage/exec';
import type {
  CompiledApp,
  CompiledRouteIR,
  DoctorCheck,
  HostInspectionPort,
  HttpMethod,
  KnowledgeState,
  MiddlewareIdentity,
  SecurityCapability,
  SourceOrigin,
} from '@nextrush/types';
import type { ApplicationModel, ModelHashes } from './types';
import { registerCompiler } from '@nextrush/core/compiler';
import type { Application, ApplicationMountRecord } from '@nextrush/core';
import {
  canonicalJson,
  effectBitNames,
  projectAppWithRoutes,
  readRouteAuthPolicy,
  type SemanticAppProjection,
  type SemanticRouteProjection,
} from './semantic-projection';
import {
  computeRouteSemanticHash,
  hashPlanProjection,
  hashSemanticProjection,
} from './model-hash';
import { sha256Hex } from './sha256';

const SECURITY_EFFECT_MASK = SECURITY_OBSERVED_EFFECTS_MASK;

export function tryCompileApplication(app: Application): CompiledApp | undefined {
  const router = (
    app as { readonly router?: { readonly compileRoutes?: unknown; readonly compileMatcher?: unknown } }
  ).router;
  if (
    router !== undefined &&
    (typeof router.compileRoutes !== 'function' || typeof router.compileMatcher !== 'function')
  ) {
    return undefined;
  }
  const portFn = (app as unknown as Partial<Record<symbol, unknown>>)[HOST_INSPECTION_PORT];
  try {
    if (typeof portFn === 'function') {
      registerCompiler();
      return (portFn as () => HostInspectionPort).call(app).compileWithObservers();
    }
    const candidate = app as unknown as { compile?: () => CompiledApp };
    if (typeof candidate.compile === 'function') {
      return candidate.compile();
    }
    return undefined;
  } catch (err) {
    if (err !== null && typeof err === 'object' && 'code' in err) {
      const code = (err as { code?: unknown }).code;
      if (code === 'APP_NOT_READY' || code === 'NO_ROUTER') return undefined;
    }
    throw err;
  }
}

interface RawRouterRoute {
  readonly method?: string;
  readonly path?: string;
  readonly mountPrefix?: string;
  readonly state?: KnowledgeState;
  readonly origin?: SourceOrigin;
  readonly schemas?: ApplicationModel['routes'][number]['schemas'];
  readonly middleware?: readonly unknown[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

interface AppLedgerSnapshot {
  readonly middleware: readonly MiddlewareIdentity[];
  readonly mounts: readonly ApplicationMountRecord[];
  readonly extensions?: unknown;
}

function resolveMiddlewareName(item: unknown): string | undefined {
  if (typeof item === 'string') return item;
  if (typeof item === 'function') {
    const tagged = item as unknown as Record<symbol, unknown>;
    const meta = tagged[MIDDLEWARE_META];
    if (
      meta !== null &&
      typeof meta === 'object' &&
      'name' in meta &&
      typeof (meta as { name?: unknown }).name === 'string' &&
      (meta as { name: string }).name.length > 0
    ) {
      return (meta as { name: string }).name;
    }
    const explicit = tagged[MIDDLEWARE_NAME_KEY];
    if (typeof explicit === 'string' && explicit.length > 0) return explicit;
    return item.name || 'anonymous';
  }
  if (
    item !== null &&
    typeof item === 'object' &&
    'name' in item &&
    typeof (item as { name?: unknown }).name === 'string' &&
    (item as { name: string }).name.length > 0
  ) {
    return (item as { name: string }).name;
  }
  return undefined;
}

function readSecuritySignals(item: unknown): readonly string[] {
  const signals: string[] = [];
  if (typeof item === 'function') {
    const tagged = item as unknown as Record<symbol, unknown>;
    const rawEffects = tagged[STAGE_EFFECTS];
    if (
      typeof rawEffects === 'number' &&
      (rawEffects & STAGE_EFFECTS_ALL_MASK) === rawEffects &&
      rawEffects > 0
    ) {
      const mask = rawEffects & SECURITY_EFFECT_MASK;
      if (mask !== 0) {
        signals.push(...effectBitNames(mask));
      }
    }
    const caps = classifySecurityCapabilities(item as Parameters<typeof classifySecurityCapabilities>[0]);
    for (const cap of caps) {
      signals.push(`capability:${cap}`);
    }
    const meta = tagged[MIDDLEWARE_META];
    if (meta !== null && typeof meta === 'object' && (meta as { category?: unknown }).category === 'security') {
      signals.push('category:security');
    }
  } else if (item !== null && typeof item === 'object' && (item as { category?: unknown }).category === 'security') {
    signals.push('category:security');
  }
  return signals;
}

function toMiddlewareNameList(value: unknown): { readonly names: string[]; readonly securitySignals: string[] } {
  if (!Array.isArray(value)) return { names: [], securitySignals: [] };
  const names: string[] = [];
  const securitySignals: string[] = [];
  for (const item of value) {
    const name = resolveMiddlewareName(item);
    if (name !== undefined) {
      names.push(name);
    }
    const signals = readSecuritySignals(item);
    for (const signal of signals) {
      securitySignals.push(signal);
    }
  }
  return { names, securitySignals };
}

export function joinPaths(prefix: string, path: string): string {
  if (!prefix || prefix === '/') return path || '/';
  const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return cleanPath === '/' ? cleanPrefix : `${cleanPrefix}${cleanPath}`;
}

function providerRoutes(snapshot: unknown): readonly RawRouterRoute[] {
  if (snapshot === null || typeof snapshot !== 'object') return [];
  const fragment: unknown = 'data' in snapshot && typeof snapshot.data === 'object' && snapshot.data !== null ? snapshot.data : snapshot;
  if (fragment === null || typeof fragment !== 'object') return [];
  if ('routes' in fragment && Array.isArray(fragment.routes)) return fragment.routes as readonly RawRouterRoute[];
  if ('registrations' in fragment && Array.isArray(fragment.registrations)) {
    return fragment.registrations as readonly RawRouterRoute[];
  }
  return [];
}

function extractRouteSchemas(
  r: RawRouterRoute,
): ApplicationModel['routes'][number]['schemas'] | undefined {
  if (r.schemas !== undefined) return r.schemas;
  const meta: unknown = r.metadata;
  if (typeof meta === 'object' && meta !== null && 'request' in meta) {
    const req = (meta as { request?: unknown }).request;
    if (req !== null && typeof req === 'object' && !Array.isArray(req)) {
      return req;
    }
  }
  return undefined;
}

export function extractRoutesFromRouter(
  router: unknown,
  mountPrefix?: string,
): {
  routes: ApplicationModel['routes'][number][];
  securityEntries: string[];
  providerFound: boolean;
} {
  if (router === null || typeof router !== 'object') {
    return { routes: [], securityEntries: [], providerFound: false };
  }
  const provider = (router as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  let rawRoutes: readonly RawRouterRoute[] = [];
  let providerFound = false;

  if (typeof provider === 'function') {
    providerFound = true;
    rawRoutes = providerRoutes(provider.call(router));
  } else if (typeof (router as { compileRoutes?: unknown }).compileRoutes === 'function') {
    rawRoutes = (router as { compileRoutes: () => readonly RawRouterRoute[] }).compileRoutes().map((r) => ({
      ...r,
      path: (r as { pattern?: string }).pattern ?? '/',
    }));
  }

  const securityEntries: string[] = [];
  const routes: ApplicationModel['routes'][number][] = rawRoutes
    .filter((r) => (r as { autoHead?: boolean }).autoHead !== true)
    .map((r) => {
      const pattern = (r as { pattern?: unknown }).pattern;
      const rawPath =
        typeof r.path === 'string'
          ? r.path
          : typeof pattern === 'string'
            ? pattern
            : '/';
      const fullPath = mountPrefix ? joinPaths(mountPrefix, rawPath) : rawPath;
      const method = (typeof r.method === 'string' ? r.method.toUpperCase() : 'GET') as HttpMethod | '*';
      const schemas = extractRouteSchemas(r);
      const stages = (r as { readonly stages?: readonly { kind: number; fn: unknown; effects?: number }[] }).stages;
      const rawMw =
        r.middleware ??
        (stages !== undefined
          ? stages.filter((s) => s.kind !== StageKind.HANDLER).map((s) => s.fn)
          : undefined);
      const mw = toMiddlewareNameList(rawMw);
      for (const signal of mw.securitySignals) {
        securityEntries.push(`rsec:${method}:${fullPath}:${signal}`);
      }
      const authPolicy = readRouteAuthPolicy(r);
      if (authPolicy !== undefined) {
        securityEntries.push(`rpol:${method}:${fullPath}:${authPolicy}`);
      }
      return {
        method,
        path: fullPath,
        ...(mountPrefix !== undefined ? { mountPrefix } : r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
        state: r.state ?? (providerFound ? 'declared' : 'inferred'),
        ...(r.origin !== undefined ? { origin: r.origin } : {}),
        ...(schemas !== undefined ? { schemas } : {}),
        middleware: mw.names,
        ...(authPolicy !== undefined ? { authPolicy } : {}),
        ...(r.metadata !== undefined ? { metadata: r.metadata } : {}),
      };
    });

  return { routes, securityEntries, providerFound };
}

function computeHashes(
  routes: ApplicationModel['routes'],
  mounts: ApplicationModel['mounts'],
  middleware: ApplicationModel['middleware'],
  extensions: readonly string[],
  environment: string,
  routeSecurityEntries: readonly string[],
  projection: SemanticAppProjection | undefined,
): ModelHashes {
  const apiCanonical = routes
    .map(
      (r) =>
        `${r.method} ${r.path} ${canonicalJson(r.middleware)} ${canonicalJson(r.schemas ?? null)} ${canonicalJson(r.metadata ?? null)}`,
    )
    .sort()
    .join('\n');
  const topologyCanonical = [
    ...mounts.map((m) => `mount:${m.prefix}:${m.state}:${String(m.childrenCount)}`),
    ...middleware.map((m) => `mw:${m.name}:${m.scope}:${m.state}`),
    ...extensions.map((e) => `ext:${e}`),
  ]
    .sort()
    .join('\n');
  const securityCanonical = [
    `env:${environment}`,
    ...[
      ...middleware
        .filter((m) => m.category === 'security')
        .map((m) => `sec:${m.name}:${m.scope}`),
      ...new Set(routeSecurityEntries),
    ].sort(),
  ].join('\n');

  const apiHash = sha256Hex(apiCanonical);
  const topologyHash = sha256Hex(topologyCanonical);
  const securityHash = sha256Hex(securityCanonical);
  const semanticHash =
    projection !== undefined
      ? hashSemanticProjection(projection)
      : sha256Hex(canonicalJson({ routes, mounts, middleware, extensions, environment }));
  const planHash =
    projection !== undefined
      ? hashPlanProjection(projection)
      : sha256Hex(canonicalJson({ compilerVersion: IR_COMPILER_VERSION, semanticHash }));
  const modelHash = sha256Hex(`${apiHash}|${topologyHash}|${securityHash}|${semanticHash}`);
  return {
    hashAlgorithm: 'sha256',
    semanticHash,
    planHash,
    apiHash,
    topologyHash,
    securityHash,
    modelHash,
  };
}

interface DiProviderLike {
  readonly token?: string;
  readonly declaredScope?: string;
  readonly effectiveScope?: string;
  readonly bubbled?: boolean;
  readonly bubbledFrom?: string;
}

interface DiInspectionLike {
  readonly providers?: readonly DiProviderLike[];
  readonly checks?: readonly unknown[];
  readonly [key: string]: unknown;
}

function normalizeDoctorCheck(value: unknown): DoctorCheck | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    typeof r.code !== 'string' ||
    (r.severity !== 'error' && r.severity !== 'warning' && r.severity !== 'info') ||
    typeof r.target !== 'string' ||
    typeof r.message !== 'string' ||
    typeof r.fix !== 'string'
  ) {
    return undefined;
  }
  const state =
    r.state === 'declared' || r.state === 'observed' || r.state === 'inferred' || r.state === 'unknown' // capability-exempt: KnowledgeState literal, not a runtime identity check
      ? r.state
      : undefined;
  return {
    id: r.id,
    code: r.code,
    severity: r.severity,
    target: r.target,
    message: r.message,
    fix: r.fix,
    retryable: r.retryable === true,
    ...(state !== undefined ? { state } : {}),
  };
}

function collectDoctorProviderChecks(
  target: unknown,
  label: string,
  out: DoctorCheck[],
  seenChecks: Set<string>,
): void {
  if (target === null || typeof target !== 'object') return;
  try {
    const provider = (target as Partial<Record<symbol, unknown>>)[DOCTOR_PROVIDER];
    if (typeof provider !== 'function') return;
    const raw: unknown = (provider as () => unknown).call(target);
    const items = Array.isArray(raw)
      ? raw
      : raw !== null && typeof raw === 'object' && 'checks' in raw && Array.isArray((raw as { checks?: unknown }).checks)
        ? (raw as { checks: unknown[] }).checks
        : [];
    for (const item of items) {
      const normalized = normalizeDoctorCheck(item);
      if (normalized === undefined) continue;
      const key = `${normalized.code}\u0000${normalized.target}`;
      if (!seenChecks.has(key)) {
        seenChecks.add(key);
        out.push(normalized);
      }
    }
  } catch (err) {
    const check: DoctorCheck = {
      id: `ax-provider-error-${label}`,
      code: 'NR_AX_PROVIDER_ERROR',
      severity: 'warning',
      target: label,
      message: `DOCTOR_PROVIDER on ${label} threw: ${describeThrown(err)}`,
      fix: `Inspect the [DOCTOR_PROVIDER]() implementation on ${label} so it returns valid DoctorCheck entries without throwing.`,
      retryable: false,
      state: 'observed',
    };
    seenChecks.add(`${check.code}\u0000${check.target}`);
    out.push(check);
  }
}

type ExtensionTarget = Partial<Record<string | symbol, unknown>>;

function isExtensionTarget(value: unknown): value is ExtensionTarget {
  return value !== null && typeof value === 'object';
}

interface DiscoveredExtension {
  readonly target: ExtensionTarget;
  readonly name: string;
}

function claimExtensionTarget(value: unknown, seen: Set<object>): ExtensionTarget | undefined {
  if (!isExtensionTarget(value) || seen.has(value)) return undefined;
  seen.add(value);
  return mayExposeProvider(value, DOCTOR_PROVIDER) || mayExposeProvider(value, INSPECT_PROVIDER)
    ? value
    : undefined;
}

function mayExposeProvider(target: ExtensionTarget, key: symbol): boolean {
  try {
    return typeof target[key] === 'function';
  } catch {
    // Hostile accessors are reported by the collectors below.
    return true;
  }
}

function discoverExtensionTargets(
  appRec: Record<string | symbol, unknown>,
  ledgerExtensions: unknown,
  decorations: Iterable<string>,
  seen: Set<object>,
): DiscoveredExtension[] {
  const found: DiscoveredExtension[] = [];
  if (Array.isArray(ledgerExtensions)) {
    (ledgerExtensions as readonly unknown[]).forEach((entry, index) => {
      const target = claimExtensionTarget(entry, seen);
      if (target === undefined) return;
      const name = safeReadString(target, 'name');
      found.push({
        target,
        name: name !== undefined && name.length > 0 ? name : `extension-${String(index)}`,
      });
    });
  }
  for (const name of decorations) {
    const target = claimExtensionTarget(appRec[name], seen);
    if (target !== undefined) found.push({ target, name });
  }
  return found;
}

function claimExtensionKey(name: string, claimed: Set<string>): string {
  let key = name;
  for (let n = 2; claimed.has(key); n++) key = `${name}#${String(n)}`;
  claimed.add(key);
  return key;
}

function sortedRecord(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function sortJsonKeys(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  return sortedRecord(Object.entries(value).map(([key, item]) => [key, sortJsonKeys(item)]));
}

function recordInspectFailure(
  label: string,
  reason: string,
  out: DoctorCheck[],
  seenChecks: Set<string>,
): void {
  const target = `${label}.inspect`;
  seenChecks.add(`NR_AX_PROVIDER_ERROR\u0000${target}`);
  out.push({
    id: `ax-provider-error-${target}`,
    code: 'NR_AX_PROVIDER_ERROR',
    severity: 'warning',
    target,
    message: `INSPECT_PROVIDER on ${label} failed: ${reason}`,
    fix: `Inspect the [INSPECT_PROVIDER]() implementation on ${label} so it synchronously returns a JSON-serializable snapshot without throwing.`,
    retryable: false,
    state: 'observed',
  });
}

function collectExtensionSnapshot(
  target: ExtensionTarget,
  label: string,
  out: DoctorCheck[],
  seenChecks: Set<string>,
): { readonly value: unknown } | undefined {
  try {
    const provider = target[INSPECT_PROVIDER];
    if (typeof provider !== 'function') return undefined;
    const raw: unknown = (provider as () => unknown).call(target);
    if (isThenable(raw)) {
      void Promise.allSettled([raw]);
      recordInspectFailure(label, 'returned a Promise', out, seenChecks);
      return undefined;
    }
    const serialized = JSON.stringify(raw) as string | undefined;
    if (serialized === undefined) {
      recordInspectFailure(label, `returned a non-JSON ${typeof raw} value`, out, seenChecks);
      return undefined;
    }
    return { value: sortJsonKeys(JSON.parse(serialized)) };
  } catch (err) {
    recordInspectFailure(label, describeThrown(err), out, seenChecks);
    return undefined;
  }
}

function collectExtensionProviders(
  targets: readonly DiscoveredExtension[],
  out: DoctorCheck[],
  seenChecks: Set<string>,
): Readonly<Record<string, unknown>> | undefined {
  const claimed = new Set<string>();
  const snapshots: [string, unknown][] = [];
  for (const { target, name } of targets) {
    const key = claimExtensionKey(name, claimed);
    const label = `extension:${key}`;
    collectDoctorProviderChecks(target, label, out, seenChecks);
    const collected = collectExtensionSnapshot(target, label, out, seenChecks);
    if (collected !== undefined) snapshots.push([key, collected.value]);
  }
  return snapshots.length > 0 ? sortedRecord(snapshots) : undefined;
}

interface WildcardPrefixEntry {
  readonly method: string;
  readonly path: string;
  readonly prefix: string;
}

function wildcardBasePrefix(path: string): string | undefined {
  if (path === '/*') return '/';
  if (path.endsWith('/*')) return path.slice(0, -1);
  return undefined;
}

function firstStaticSegment(path: string): string {
  const start = path.startsWith('/') ? 1 : 0;
  const slash = path.indexOf('/', start);
  return slash === -1 ? path.slice(start) : path.slice(start, slash);
}

function extractDiInspection(appAny: Record<string | symbol, unknown>): DiInspectionLike | undefined {
  const classInspect = appAny[CLASS_INSPECTION_KEY];
  if (typeof classInspect === 'function') {
    const res: unknown = (classInspect as () => unknown)();
    if (res !== null && typeof res === 'object') return res as DiInspectionLike;
  }
  const container = appAny.container ?? appAny[CLASS_CONTAINER_KEY];
  if (container === null || typeof container !== 'object') return undefined;
  const containerRec = container as Record<string | symbol, unknown>;
  if (typeof containerRec.inspect === 'function') {
    const res: unknown = (containerRec.inspect as () => unknown)();
    if (res !== null && typeof res === 'object') return res as DiInspectionLike;
  }
  const provider = containerRec[INSPECT_PROVIDER];
  if (typeof provider === 'function') {
    const fragment: unknown = (provider as () => unknown).call(container);
    if (fragment !== null && typeof fragment === 'object') {
      const data = 'data' in fragment ? (fragment as { data?: unknown }).data : fragment;
      if (data !== null && typeof data === 'object') return data as DiInspectionLike;
    }
  }
  return undefined;
}

export interface ApplicationModelBuildResult {
  readonly model: ApplicationModel;
  readonly compiled: CompiledApp | undefined;
  readonly hasErrorHandler: boolean;
}

function buildApplicationModelUncached(app: Application): ApplicationModelBuildResult {
  const intro = app.introspect();
  const appRec = app as unknown as Record<string | symbol, unknown> & {
    container?: unknown;
    [INSPECT_PROVIDER]?: () => AppLedgerSnapshot;
  };

  const environment = intro.isProduction ? 'production' : 'development';
  const ready = intro.ready;
  const extensions = [...intro.extensionNames];
  const router = intro.router;

  const ledger: AppLedgerSnapshot =
    typeof appRec[INSPECT_PROVIDER] === 'function'
      ? appRec[INSPECT_PROVIDER]()
      : { middleware: [], mounts: [] };

  const missingProviders: string[] = [];
  const checks: DoctorCheck[] = [];
  const allRoutes: ApplicationModel['routes'][number][] = [];
  const routeSecurityEntries: string[] = [];

  const rootRouteKeys = new Set<string>();
  if (router !== undefined) {
    const rootRes = extractRoutesFromRouter(router);
    allRoutes.push(...rootRes.routes);
    for (const r of rootRes.routes) {
      if (r.mountPrefix !== undefined) rootRouteKeys.add(`${r.method} ${r.path}`);
    }
    routeSecurityEntries.push(...rootRes.securityEntries);
    if (!rootRes.providerFound) {
      missingProviders.push('router');
    }
  } else {
    missingProviders.push('router');
  }

  const mounts: ApplicationModel['mounts'][number][] = ledger.mounts.map((m) => {
    const childRes = extractRoutesFromRouter(m.router, m.prefix);
    for (const r of childRes.routes) {
      if (m.baked !== true || !rootRouteKeys.has(`${r.method} ${r.path}`)) allRoutes.push(r);
    }
    routeSecurityEntries.push(...childRes.securityEntries);
    if (!childRes.providerFound) {
      missingProviders.push(`mount:${m.prefix}`);
    }
    const childGetPaths = new Set<string>();
    for (const route of childRes.routes) {
      if (route.method === 'GET') childGetPaths.add(route.path);
    }
    let childrenCount = 0;
    for (const route of childRes.routes) {
      if (route.method !== 'HEAD' || !childGetPaths.has(route.path)) childrenCount++;
    }
    return {
      prefix: m.prefix,
      state: m.state,
      childrenCount,
    };
  });

  const unknownMwCount = ledger.middleware.filter((m) => m.state === 'unknown').length; // capability-exempt: KnowledgeState literal, not a runtime identity check
  if (unknownMwCount > 0) {
    checks.push({
      id: 'NR_AX_OPAQUE_MIDDLEWARE',
      code: 'NR_AX_OPAQUE_MIDDLEWARE',
      severity: 'info',
      target: 'Application.middleware',
      message: `${String(unknownMwCount)} middleware function(s) have no MIDDLEWARE_META tag (state: "unknown").`,
      fix: 'Stamp MIDDLEWARE_META on custom middleware or use built-in @nextrush/middleware/* helpers for full AX visibility.',
      retryable: false,
      state: 'observed',
    });
  }

  const mountSeqs = ledger.mounts
    .map((m) => m.seq)
    .filter((s): s is number => typeof s === 'number');
  if (mountSeqs.length > 0) {
    let firstMountSeq = mountSeqs[0]!;
    for (let i = 1; i < mountSeqs.length; i++) {
      if (mountSeqs[i]! < firstMountSeq) firstMountSeq = mountSeqs[i]!;
    }
    const misordered = ledger.middleware.some(
      (m) => m.category === 'error-handling' && typeof m.seq === 'number' && m.seq > firstMountSeq
    );
    if (misordered) {
      checks.push({
        id: 'ERROR_HANDLER_AFTER_ROUTES',
        code: 'ERROR_HANDLER_AFTER_ROUTES',
        severity: 'error',
        confidence: 'high',
        target: 'Application.middleware',
        message: 'errorHandler() is registered after one or more mounted routes and will not catch errors thrown by earlier routes.',
        fix: 'Register app.use(errorHandler()) before calling app.route(...) so it wraps all downstream routes.',
        retryable: false,
        state: 'observed',
      });
    }
  }

  const seenRouteKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  const rootWildcardsByMethod = new Map<string, WildcardPrefixEntry[]>();
  const segmentedWildcards = new Map<string, WildcardPrefixEntry[]>();
  for (const cur of allRoutes) {
    const key = `${cur.method} ${cur.path}`;
    if (seenRouteKeys.has(key) && !duplicateKeys.has(key)) {
      duplicateKeys.add(key);
      checks.push({
        id: `duplicate-${cur.method}-${cur.path}`,
        code: 'NR_RTR_DUPLICATE_ROUTE',
        severity: 'warning',
        target: key,
        message: `Route "${key}" is registered more than once across the application and mounted routers.`,
        fix: `Remove the duplicate registration for "${key}" or mount one router under a distinct prefix.`,
        retryable: false,
        state: 'declared',
      });
    } else {
      seenRouteKeys.add(key);
    }

    const checkWildcards = (candidates: readonly WildcardPrefixEntry[] | undefined): void => {
      if (candidates === undefined) return;
      for (const wc of candidates) {
        if (
          (wc.method === cur.method || wc.method === '*' || cur.method === '*') &&
          cur.path.startsWith(wc.prefix) &&
          cur.path !== wc.path
        ) {
          checks.push({
            id: `shadowed-${cur.method}-${cur.path}`,
            code: 'NR_RTR_SHADOWED_ROUTE',
            severity: 'error',
            confidence: 'high',
            target: `${cur.method} ${cur.path}`,
            message: `Wildcard route "${wc.method} ${wc.path}" was registered before "${cur.method} ${cur.path}".`,
            fix: `Register static/narrower routes like "${cur.path}" before wildcard "${wc.path}".`,
            retryable: false,
            state: 'inferred',
          });
        }
      }
    };
    checkWildcards(rootWildcardsByMethod.get(cur.method));
    if (cur.method !== '*') {
      checkWildcards(rootWildcardsByMethod.get('*'));
    }
    const firstSeg = firstStaticSegment(cur.path);
    if (firstSeg.length > 0) {
      checkWildcards(segmentedWildcards.get(firstSeg));
    }

    const wcPrefix = wildcardBasePrefix(cur.path);
    if (wcPrefix !== undefined) {
      const entry: WildcardPrefixEntry = { method: cur.method, path: cur.path, prefix: wcPrefix };
      if (wcPrefix === '/') {
        let methodBucket = rootWildcardsByMethod.get(cur.method);
        if (methodBucket === undefined) {
          methodBucket = [];
          rootWildcardsByMethod.set(cur.method, methodBucket);
        }
        methodBucket.push(entry);
      } else {
        const seg = firstStaticSegment(wcPrefix);
        let bucket = segmentedWildcards.get(seg);
        if (bucket === undefined) {
          bucket = [];
          segmentedWildcards.set(seg, bucket);
        }
        bucket.push(entry);
      }
    }
  }

  const seenChecks = new Set<string>();
  for (const existing of checks) {
    seenChecks.add(`${existing.code}\u0000${existing.target}`);
  }

  const di = extractDiInspection(appRec);
  const bubbledTargets = new Set<string>();
  if (di !== undefined && Array.isArray(di.providers)) {
    const providers: readonly DiProviderLike[] = di.providers;
    for (const provider of providers) {
      if (provider.bubbled === true) {
        const token = typeof provider.token === 'string' ? provider.token : 'unknown';
        bubbledTargets.add(token);
        const declaredScope = typeof provider.declaredScope === 'string' ? provider.declaredScope : 'singleton';
        const effectiveScope = typeof provider.effectiveScope === 'string' ? provider.effectiveScope : 'request';
        const bubbledFrom = typeof provider.bubbledFrom === 'string' ? provider.bubbledFrom : 'unknown';
        const bubbledCheck: DoctorCheck = {
          id: `di-bubbled-${token}`,
          code: 'NR_DI_SCOPE_BUBBLED',
          severity: 'warning',
          target: token,
          message: `${token} was declared as "${declaredScope}" but bubbled to "${effectiveScope}" due to dependency "${bubbledFrom}".`,
          fix: `Align ${token} scope to "${effectiveScope}" or change "${bubbledFrom}" to singleton.`,
          retryable: false,
          state: 'observed',
        };
        seenChecks.add(`${bubbledCheck.code}\u0000${bubbledCheck.target}`);
        checks.push(bubbledCheck);
      }
    }
  }
  if (di !== undefined) {
    try {
      const diChecks = di.checks;
      if (Array.isArray(diChecks)) {
        for (const item of diChecks) {
          const normalized = normalizeDoctorCheck(item);
          if (normalized === undefined) continue;
          if (normalized.code === 'NR_CHECK_SCOPE_BUBBLED' && bubbledTargets.has(normalized.target)) continue;
          const checkKey = `${normalized.code}\u0000${normalized.target}`;
          if (!seenChecks.has(checkKey)) {
            seenChecks.add(checkKey);
            checks.push(normalized);
          }
        }
      }
    } catch (err) {
      const errCheck: DoctorCheck = {
        id: 'ax-di-checks-error',
        code: 'NR_AX_PROVIDER_ERROR',
        severity: 'warning',
        target: 'DI.checks',
        message: `Reading DI inspection checks threw: ${describeThrown(err)}`,
        fix: 'Ensure DI inspection returns a plain array of DoctorCheck objects.',
        retryable: false,
        state: 'observed',
      };
      seenChecks.add(`${errCheck.code}\u0000${errCheck.target}`);
      checks.push(errCheck);
    }
  }

  collectDoctorProviderChecks(appRec, 'Application', checks, seenChecks);
  if (router !== undefined) collectDoctorProviderChecks(router, 'Router', checks, seenChecks);
  for (const m of ledger.mounts) collectDoctorProviderChecks(m.router, `mount:${m.prefix}`, checks, seenChecks);
  const container = appRec.container ?? appRec[CLASS_CONTAINER_KEY];
  if (container !== undefined) collectDoctorProviderChecks(container, 'Container', checks, seenChecks);

  const inspectedTargets = new Set<object>([appRec]);
  for (const known of [router, container, ...ledger.mounts.map((m) => m.router)]) {
    if (isExtensionTarget(known)) inspectedTargets.add(known);
  }
  const extensionSnapshots = collectExtensionProviders(
    discoverExtensionTargets(appRec, ledger.extensions, intro.decorations, inspectedTargets),
    checks,
    seenChecks,
  );

  const compiled = tryCompileApplication(app);
  const projectedApp = compiled !== undefined ? projectAppWithRoutes(compiled.ir) : undefined;
  const compiledByKey = new Map<
    string,
    { readonly route: CompiledRouteIR; readonly projected: SemanticRouteProjection }
  >();
  if (compiled !== undefined && projectedApp !== undefined) {
    for (let i = 0; i < compiled.ir.routes.length; i++) {
      const compiledRoute = compiled.ir.routes[i]!;
      if (compiledRoute.autoHead) continue;
      compiledByKey.set(`${compiledRoute.method}\0${compiledRoute.pattern}`, {
        route: compiledRoute,
        projected: projectedApp.routesByIndex[i]!,
      });
    }
  }

  const enrichedRoutes: ApplicationModel['routes'][number][] = allRoutes.map((route) => {
    const entry = compiledByKey.get(`${route.method}\0${route.path}`);
    if (entry === undefined) return route;
    const { route: compiledRoute, projected } = entry;
    let combinedEffects = 0;
    for (const stage of projected.stages) {
      combinedEffects |= stage.effects;
    }
    const secMask = combinedEffects & SECURITY_EFFECT_MASK;
    if (secMask !== 0) {
      for (const name of effectBitNames(secMask)) {
        routeSecurityEntries.push(`rsec:${route.method}:${route.path}:${name}`);
      }
    }
    const routeCapSet = new Set<SecurityCapability>();
    for (const stage of projected.stages) {
      if (stage.securityCapabilities !== undefined) {
        for (const cap of stage.securityCapabilities) routeCapSet.add(cap);
      }
    }
    const routeCapabilities = [...routeCapSet].sort();
    for (const cap of routeCapabilities) {
      routeSecurityEntries.push(`rsec:${route.method}:${route.path}:capability:${cap}`);
    }
    const compiledAuthPolicy = projected.authPolicy ?? route.authPolicy;
    if (compiledAuthPolicy !== undefined) {
      routeSecurityEntries.push(`rpol:${route.method}:${route.path}:${compiledAuthPolicy}`);
    }
    const effectiveStages = filterEffectiveStages(compiledRoute.stages, compiledRoute.method);
    let tenantScoped = false;
    for (const stage of effectiveStages) {
      if (isTenancyStage(stage.fn)) {
        tenantScoped = true;
        break;
      }
      if (stage.kind === StageKind.HANDLER) break;
    }
    if (tenantScoped) {
      routeSecurityEntries.push(`rsec:${route.method}:${route.path}:tenant-scoped`);
    }
    return {
      ...route,
      executionTier: compiledRoute.executionTier,
      ...(compiledAuthPolicy !== undefined ? { authPolicy: compiledAuthPolicy } : {}),
      effects: combinedEffects,
      effectNames: effectBitNames(combinedEffects),
      ...(routeCapabilities.length > 0 ? { securityCapabilities: routeCapabilities } : {}),
      ...(tenantScoped ? { tenantScoped: true } : {}),
      params: compiledRoute.params,
      routeSemanticHash: computeRouteSemanticHash(projected),
    };
  });

  const hashes = computeHashes(
    enrichedRoutes,
    mounts,
    ledger.middleware,
    extensions,
    environment,
    routeSecurityEntries,
    projectedApp?.projection,
  );

  return {
    compiled,
    hasErrorHandler:
      intro.hasErrorHandler || ledger.middleware.some((m) => m.category === 'error-handling'),
    model: {
      schema: 'nextrush.model.v1',
      environment,
      ready,
      hashes,
      routes: enrichedRoutes,
      mounts,
      middleware: ledger.middleware,
      extensions,
      ...(extensionSnapshots !== undefined ? { extensionSnapshots } : {}),
      ...(di !== undefined ? { di } : {}),
      checks,
      missingProviders,
    },
  };
}

export interface BuildModelOptions {
  readonly fresh?: boolean;
}

interface CachedModelEntry {
  readonly epoch: number;
  readonly routeCount: number;
  readonly result: ApplicationModelBuildResult;
}

const SEALED_MODEL_CACHE = new WeakMap<Application, CachedModelEntry>();

function readAppCacheKey(app: Application): { readonly ready: boolean; readonly epoch: number; readonly routeCount: number } {
  const appRec = app as unknown as {
    readonly isReady?: boolean;
    readonly _lifecycleEpoch?: number;
    readonly router?: { readonly getRoutes?: () => readonly unknown[] };
  };
  const ready = appRec.isReady === true;
  const epoch = typeof appRec._lifecycleEpoch === 'number' ? appRec._lifecycleEpoch : 0;
  const routeCount = typeof appRec.router?.getRoutes === 'function' ? appRec.router.getRoutes().length : -1;
  return { ready, epoch, routeCount };
}

export function buildApplicationModelInternal(
  app: Application,
  options?: BuildModelOptions,
): ApplicationModelBuildResult {
  const cacheKey = readAppCacheKey(app);
  if (cacheKey.ready && options?.fresh !== true) {
    const cached = SEALED_MODEL_CACHE.get(app);
    if (
      cached !== undefined &&
      cached.epoch === cacheKey.epoch &&
      cached.routeCount === cacheKey.routeCount
    ) {
      return cached.result;
    }
  }
  const built = buildApplicationModelUncached(app);
  if (cacheKey.ready) {
    SEALED_MODEL_CACHE.set(app, {
      epoch: cacheKey.epoch,
      routeCount: cacheKey.routeCount,
      result: built,
    });
  }
  return built;
}

export function buildApplicationModel(
  app: Application,
  options?: BuildModelOptions,
): ApplicationModel {
  return buildApplicationModelInternal(app, options).model;
}
