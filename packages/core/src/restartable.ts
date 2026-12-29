import { NextRushError } from '@nextrush/errors';
import { HTTP_METHODS } from '@nextrush/http-codec/http';
import { ROUTER_LEDGER } from '@nextrush/http-codec/symbols';
import { CLASS_REBIND_KEY, INSPECT_PROVIDER, ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  HttpMethod,
  Middleware,
  RouteEntry,
  RouteMetadata,
} from '@nextrush/types';
import { Application } from './application';
import {
  applyRouterSeal,
  bootStacks,
  currentRouteKeys,
  markBootRouterResidueIfNeeded,
  resetBootStacks,
  routeKeysOf,
  safeLogShutdownError,
  setsEqual,
  type ApplicationBootTarget,
  type ProtocolRouter,
  type RestartableLifecycleHooks,
} from './application-boot';
import type { ApplicationOptions } from './application-types';
import type { PipelineSegment } from './compiler/pipeline-segments';
import { assertCompiledRoutes } from './compiler/router-options';
import {
  claimRoutedRouter,
  diffRouterRoutes,
  mountAsApp,
  type MountDeltaCollector,
  snapshotRouterRoutes,
  supportsMountDelta,
} from './route-mount';

export type { ApplicationOptions } from './application-types';

export interface RestartableApplication extends Application {
  readonly isRestartable: true;
}

type ReplayGroupOp =
  | {
      readonly kind: 'route';
      readonly method: HttpMethod;
      readonly subPath: string;
      readonly entries: readonly RouteEntry[];
    }
  | {
      readonly kind: 'all';
      readonly subPath: string;
      readonly entries: readonly RouteEntry[];
    };

type ReplayOp =
  | {
      readonly kind: 'route';
      readonly method: HttpMethod;
      readonly localPath: string;
      readonly entries: readonly RouteEntry[];
    }
  | {
      readonly kind: 'all';
      readonly localPath: string;
      readonly entries: readonly RouteEntry[];
    }
  | {
      readonly kind: 'group';
      readonly localGroupPrefix: string;
      readonly ops: readonly ReplayGroupOp[];
    };

interface BootRouterSnapshot {
  readonly routerMiddleware: readonly Middleware[];
  readonly replayOps: readonly ReplayOp[];
  readonly bakedMounts: readonly {
    readonly index: number;
    readonly seg: Extract<PipelineSegment, { readonly kind: 'baked-mount' }>;
  }[];
  readonly canReplay: boolean;
}

function normalizeRegPath(path: string, prefix: string, strict: boolean): string {
  let joinedPrefix = prefix;
  if (joinedPrefix.endsWith('/') && path.startsWith('/')) {
    joinedPrefix = joinedPrefix.slice(0, -1);
  }
  let normalized = joinedPrefix + path;
  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }
  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function stripRegPrefix(fullPath: string, prefix: string, strict: boolean): string | undefined {
  if (prefix === '' || prefix === '/') {
    return normalizeRegPath(fullPath, prefix, strict) === fullPath ? fullPath : undefined;
  }
  const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  let candidate: string;
  if (fullPath === cleanPrefix) {
    candidate = strict ? '' : '/';
  } else if (fullPath.startsWith(`${cleanPrefix}/`)) {
    candidate = fullPath.slice(cleanPrefix.length);
  } else {
    return undefined;
  }
  return normalizeRegPath(candidate, prefix, strict) === fullPath ? candidate : undefined;
}

function buildRouteReplayEntries(
  route: CompiledRouteIR,
  ownEntries: readonly Middleware[]
): readonly RouteEntry[] {
  let meta: RouteMetadata | undefined = route.metadata;
  if (
    route.method === 'QUERY' &&
    route.acceptQuery !== undefined &&
    route.metadata?.acceptQuery === undefined
  ) {
    meta = { ...(route.metadata ?? {}), acceptQuery: route.acceptQuery };
  }
  if (meta === undefined) return ownEntries;
  return [{ [ROUTE_METADATA]: meta }, ...ownEntries];
}

function sameMiddlewareList(a: readonly Middleware[], b: readonly Middleware[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function hasEncodedParamConstraints(route: CompiledRouteIR): boolean {
  for (const param of route.params) {
    if (param.constraint !== undefined && !route.pattern.includes(`:${param.name}<`)) {
      return false;
    }
  }
  return true;
}

function sameMetadataValue(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > 32 || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!sameMetadataValue(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a) {
      if (!b.has(k) || !sameMetadataValue(v, b.get(k), depth + 1)) return false;
    }
    return true;
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
    for (const v of a) {
      if (!b.has(v)) return false;
    }
    return true;
  }
  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.hasOwn(b, k)) return false;
    if (
      !sameMetadataValue(
        (a as Record<PropertyKey, unknown>)[k],
        (b as Record<PropertyKey, unknown>)[k],
        depth + 1
      )
    ) {
      return false;
    }
  }
  return true;
}

function captureBootRouterSnapshot(
  target: ApplicationBootTarget,
  router: ProtocolRouter,
  routes: readonly CompiledRouteIR[]
): BootRouterSnapshot | undefined {
  const resettable = router as unknown as {
    reset?: unknown;
    route?: unknown;
    use?: unknown;
    all?: unknown;
    group?: unknown;
    [ROUTER_LEDGER]?: () => {
      routerMiddleware?: unknown;
      mounts?: unknown;
    };
    [INSPECT_PROVIDER]?: () => {
      data?: { prefix?: unknown; strict?: unknown; routerMiddleware?: unknown; mounts?: unknown };
    };
  };
  const hasLedger = typeof resettable[ROUTER_LEDGER] === 'function';
  const hasInspect = typeof resettable[INSPECT_PROVIDER] === 'function';
  if (
    typeof resettable.reset !== 'function' ||
    typeof resettable.route !== 'function' ||
    typeof resettable.use !== 'function' ||
    (!hasLedger && !hasInspect)
  ) {
    return undefined;
  }
  const ledgerData = hasLedger ? resettable[ROUTER_LEDGER]!() : undefined;
  const inspectData =
    ledgerData === undefined && hasInspect ? resettable[INSPECT_PROVIDER]!().data : undefined;
  const rawMw = ledgerData !== undefined ? ledgerData.routerMiddleware : inspectData?.routerMiddleware;
  const rawMounts = ledgerData !== undefined ? ledgerData.mounts : inspectData?.mounts;
  if (!Array.isArray(rawMw) || !Array.isArray(rawMounts)) return undefined;

  const directOpts = (router as unknown as {
    matchingOptions?: { prefix?: unknown; strict?: unknown };
  }).matchingOptions;
  const prefix =
    typeof directOpts?.prefix === 'string'
      ? directOpts.prefix
      : typeof inspectData?.prefix === 'string'
        ? inspectData.prefix
        : '';
  const strict =
    typeof directOpts?.strict === 'boolean' ? directOpts.strict : inspectData?.strict === true;
  const routerMiddleware = rawMw.slice() as Middleware[];
  const bakedMounts: {
    readonly index: number;
    readonly seg: Extract<PipelineSegment, { readonly kind: 'baked-mount' }>;
  }[] = [];
  const bakedOrdinals = new Set<number>();
  for (let i = 0; i < target._segments.length; i++) {
    const seg = target._segments[i]!;
    if (seg.kind !== 'baked-mount') continue;
    bakedMounts.push({ index: i, seg });
    if (seg.ordinals !== undefined) {
      for (const ord of seg.ordinals) bakedOrdinals.add(ord);
    }
  }
  if (bakedMounts.length === 0 && rawMounts.length > 0) {
    return { routerMiddleware, replayOps: [], bakedMounts, canReplay: false };
  }

  const replayOps: ReplayOp[] = [];
  const groupedOps = new Map<string, ReplayGroupOp[]>();
  const anyGroups = new Map<string, CompiledRouteIR[]>();
  const allMethods = HTTP_METHODS;

  const failSnapshot = (): BootRouterSnapshot => ({
    routerMiddleware,
    replayOps: [],
    bakedMounts,
    canReplay: false,
  });

  const pushReplayOp = (
    kind: 'route' | 'all',
    route: CompiledRouteIR,
    entries: readonly RouteEntry[]
  ): boolean => {
    if (route.groupPrefix !== undefined) {
      if (typeof resettable.group !== 'function') return false;
      if (strict && route.pattern === `${route.groupPrefix}/`) return false;
      const localGroupPrefix = stripRegPrefix(route.groupPrefix, prefix, strict);
      const subPath = stripRegPrefix(route.pattern, route.groupPrefix, strict);
      if (localGroupPrefix === undefined || subPath === undefined) return false;
      let list = groupedOps.get(localGroupPrefix);
      if (list === undefined) {
        list = [];
        groupedOps.set(localGroupPrefix, list);
      }
      list.push(
        kind === 'all'
          ? { kind: 'all', subPath, entries }
          : { kind: 'route', method: route.method, subPath, entries }
      );
      return true;
    }
    const localPath = stripRegPrefix(route.pattern, prefix, strict);
    if (localPath === undefined) return false;
    replayOps.push(
      kind === 'all'
        ? { kind: 'all', localPath, entries }
        : { kind: 'route', method: route.method, localPath, entries }
    );
    return true;
  };

  for (const r of routes) {
    if (r.mountOrdinal !== undefined) {
      if (!bakedOrdinals.has(r.mountOrdinal)) return failSnapshot();
      continue;
    }
    if (r.mountPrefix !== undefined) return failSnapshot();
    if (r.autoHead) continue;
    if (r.stages.length <= routerMiddleware.length || !hasEncodedParamConstraints(r)) {
      return failSnapshot();
    }
    if (r.isAnyMethod === true) {
      const key = `${r.groupPrefix ?? ''}\0${r.pattern}`;
      let list = anyGroups.get(key);
      if (list === undefined) {
        list = [];
        anyGroups.set(key, list);
      }
      list.push(r);
      continue;
    }
    const ownEntries = r.stages.slice(routerMiddleware.length).map((s) => s.fn);
    if (!pushReplayOp('route', r, buildRouteReplayEntries(r, ownEntries))) return failSnapshot();
  }

  for (const groupRoutes of anyGroups.values()) {
    if (typeof resettable.all !== 'function') return failSnapshot();
    if (groupRoutes.length !== allMethods.length) return failSnapshot();
    const seenMethods = new Set<HttpMethod>();
    const sample = groupRoutes[0]!;
    const sampleOwn = sample.stages.slice(routerMiddleware.length).map((s) => s.fn);
    let queryRoute: CompiledRouteIR | undefined;
    for (const r of groupRoutes) {
      if (seenMethods.has(r.method)) return failSnapshot();
      seenMethods.add(r.method);
      const own = r.stages.slice(routerMiddleware.length).map((s) => s.fn);
      if (!sameMiddlewareList(sampleOwn, own)) return failSnapshot();
      if (!sameMetadataValue(r.metadata, sample.metadata)) return failSnapshot();
      if (r.method === 'QUERY') queryRoute = r;
    }
    for (const m of allMethods) {
      if (!seenMethods.has(m)) return failSnapshot();
    }
    if (!pushReplayOp('all', queryRoute ?? sample, buildRouteReplayEntries(queryRoute ?? sample, sampleOwn))) {
      return failSnapshot();
    }
  }

  for (const [localGroupPrefix, ops] of groupedOps) {
    replayOps.push({ kind: 'group', localGroupPrefix, ops });
  }

  return { routerMiddleware, replayOps, bakedMounts, canReplay: true };
}

function saveRestartableBootBaselines(
  target: ApplicationBootTarget
): readonly CompiledRouteIR[] | undefined {
  target._bootBaselines = bootStacks(target).map((s) => s.length);
  const r = target.router;
  if (r === undefined) {
    target._bootRouteBaseline = undefined;
    target._bootRouterSnapshot = undefined;
    return undefined;
  }
  const needsSnapshot =
    target.extensions.length > 0 ||
    target._segments.some((s) => s.kind === 'baked-mount' && !s.applied);
  const hasClassRebind =
    typeof (target as unknown as Record<symbol, unknown>)[CLASS_REBIND_KEY] === 'function';
  if (
    !needsSnapshot &&
    !target.isProduction &&
    !hasClassRebind &&
    (r as { readonly childRouters?: unknown }).childRouters !== undefined
  ) {
    target._bootRouteBaseline = undefined;
    target._bootRouterSnapshot = undefined;
    return undefined;
  }
  const routes = assertCompiledRoutes(r.compileRoutes(), 'app.ready()');
  target._bootRouteBaseline = routeKeysOf(routes);
  target._bootRouterSnapshot = needsSnapshot
    ? captureBootRouterSnapshot(target, r, routes)
    : undefined;
  return needsSnapshot ? undefined : routes;
}

function hasBootRouterDelta(target: ApplicationBootTarget): 'none' | 'delta' | 'corrupt' {
  const baselineSegmentCount = target._bootBaselines?.[0] ?? target._segments.length;
  const baseline = target._bootRouteBaseline;
  if (baseline !== undefined) {
    try {
      const current = currentRouteKeys(target);
      if (current !== undefined && !setsEqual(current, baseline)) {
        return 'delta';
      }
    } catch {
      return 'corrupt';
    }
  }
  if (
    target._segments
      .slice(baselineSegmentCount)
      .some((seg) => seg.kind === 'baked-mount' && seg.applied === true)
  ) {
    return 'delta';
  }
  return 'none';
}

function missingGroupMethod(verb: string): never {
  throw new NextRushError(`Replay group is missing required ${verb}() method.`, {
    code: 'NR_CORE_BOOT_REPLAY_FAILED',
    fix: `Ensure the router group passed to createRestartableApp({ router }) implements ${verb}().`,
  });
}

function tryRestoreBootRouterSnapshot(
  target: ApplicationBootTarget,
  unsealAfterRestore = false
): boolean {
  const router = target.router;
  const snapshot = target._bootRouterSnapshot as BootRouterSnapshot | undefined;
  const baseline = target._bootRouteBaseline;
  if (router === undefined || snapshot === undefined || baseline === undefined || !snapshot.canReplay) {
    return false;
  }
  const replayable = router as unknown as {
    reset: () => void;
    use: (mw: Middleware) => unknown;
    route: (method: HttpMethod, path: string, ...entries: RouteEntry[]) => unknown;
    all?: (path: string, ...entries: RouteEntry[]) => unknown;
    group?: (
      prefix: string,
      middleware: Middleware[],
      callback: (group: Record<string, (...args: unknown[]) => unknown>) => void
    ) => unknown;
  };
  let claimedAny = false;
  const pendingBakedResets: {
    readonly index: number;
    readonly seg: Extract<PipelineSegment, { readonly kind: 'baked-mount' }>;
  }[] = [];
  try {
    replayable.reset();
    for (const mw of snapshot.routerMiddleware) {
      replayable.use(mw);
    }
    for (const op of snapshot.replayOps) {
      if (op.kind === 'route') {
        replayable.route(op.method, op.localPath, ...op.entries);
      } else if (op.kind === 'all') {
        replayable.all!(op.localPath, ...op.entries);
      } else {
        replayable.group!(op.localGroupPrefix, [], (grp) => {
          for (const gop of op.ops) {
            const verb = gop.kind === 'all' ? 'all' : gop.method.toLowerCase();
            const fn = grp[verb];
            if (typeof fn !== 'function') missingGroupMethod(verb);
            fn.call(grp, gop.subPath, ...gop.entries);
          }
        });
      }
    }
    const useDelta = supportsMountDelta(router);
    for (const item of snapshot.bakedMounts) {
      const seg = item.seg;
      if (seg.applied !== true) {
        pendingBakedResets.push(item);
        continue;
      }
      const deltaCollector: MountDeltaCollector | undefined = useDelta
        ? { patterns: [] }
        : undefined;
      const before = useDelta ? undefined : snapshotRouterRoutes(router, 'app.close()');
      for (const prefix of seg.prefixes) {
        claimRoutedRouter(prefix, seg.router, 'app.close()', target);
        claimedAny = true;
      }
      mountAsApp(router, seg.mountPath, seg.router, target, deltaCollector);
      const delta = deltaCollector ?? diffRouterRoutes(router, before!, 'app.close()');
      target._segments[item.index] = {
        ...seg,
        patterns: delta.patterns,
        ...(delta.ordinals !== undefined ? { ordinals: delta.ordinals } : {}),
      };
    }
    const restored = currentRouteKeys(target);
    const matched = restored !== undefined && setsEqual(restored, baseline);
    if (matched) {
      for (const item of pendingBakedResets) {
        target._segments[item.index] = item.seg;
      }
    }
    if ((!matched || unsealAfterRestore) && claimedAny) {
      applyRouterSeal(target, false);
    }
    return matched;
  } catch (err) {
    if (claimedAny) {
      applyRouterSeal(target, false);
    }
    safeLogShutdownError(target, 'Failed to restore router snapshot during shutdown:', err);
    return false;
  }
}

const RESTARTABLE_HOOKS: RestartableLifecycleHooks = Object.freeze({
  onBeforeBoot: saveRestartableBootBaselines,
  onAfterClose(target: ApplicationBootTarget): void {
    let restoredRouter = false;
    const routerDelta = hasBootRouterDelta(target);
    if (routerDelta === 'delta') {
      restoredRouter = tryRestoreBootRouterSnapshot(target, true);
      if (!restoredRouter) {
        target._bootResiduePoisoned = true;
        markBootRouterResidueIfNeeded(target);
      }
    } else if (routerDelta === 'corrupt') {
      target._bootResiduePoisoned = true;
      markBootRouterResidueIfNeeded(target);
    }
    resetBootStacks(target, restoredRouter);
  },
});

export function createRestartableApp(options?: ApplicationOptions): RestartableApplication {
  const app = new Application(options);
  app._restartableHooks = RESTARTABLE_HOOKS;
  Object.defineProperty(app, 'isRestartable', {
    value: true,
    enumerable: true,
    writable: false,
    configurable: false,
  });
  return app as RestartableApplication;
}
