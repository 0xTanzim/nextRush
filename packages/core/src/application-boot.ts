import { NextRushError, toError } from '@nextrush/errors';
import { createUniversalFetchHandler, type WebStreamRunners } from '@nextrush/runtime';
import { INSPECT_PROVIDER, SECURITY_AUDIT, ROUTES_OWNER_KEY, ROUTES_OWNERS_KEY } from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Container,
  Extension,
  ExtensionContext,
  ExtensionHost,
  HttpMethod,
  Logger,
  Middleware,
  Router,
  SecurityAuditCheck,
  TeardownContext,
  TelemetryObserver,
  UniversalFetchHandler,
} from '@nextrush/types';
import { OBSERVE_HANDLE_KEY, ROUTER_SEAL_CONTROL_KEY } from '@nextrush/stage-meta';
import type { ApplicationOptions } from './application-types';
import type { PipelineSegment } from './compiler/pipeline-segments';
import { assertCompiledRoutes, assertCompilableRouter } from './compiler/router-options';
import {
  claimRoutedRouter,
  diffRouterRoutes,
  mountAsApp,
  releaseRoutedRouterClaim,
  snapshotRouterRoutes,
  tryDiffRouterRoutes,
} from './route-mount';
import {
  FLAG_DRAINING,
  FLAG_READY,
  FLAG_ROUTER_MOUNTED,
  FLAG_RUNNING,
  createUnboundedTeardownContext,
  runTeardownGraph,
  validateExtensionNeedsExist,
  type CloseOptions,
  type TeardownRegistration,
} from './lifecycle';

interface BootRouterSnapshot {
  readonly routes: readonly CompiledRouteIR[];
  readonly routerMiddleware: readonly Middleware[];
  readonly bakedMounts: readonly {
    readonly index: number;
    readonly seg: Extract<PipelineSegment, { readonly kind: 'baked-mount' }>;
  }[];
  readonly canReplay: boolean;
}

export interface ApplicationBootTarget extends ExtensionHost {
  readonly logger: Logger;
  readonly options: ApplicationOptions;
  readonly capabilities: { delete(key: symbol | string): boolean };
  readonly router?: Router;
  readonly container?: Container;
  readonly isProduction: boolean;
  readonly _segments: PipelineSegment[];
  readonly securityAudits: SecurityAuditCheck[];
  readonly extensions: Extension<unknown>[];
  readonly extensionNames: Set<string>;
  readonly teardownRegistrations: TeardownRegistration[];
  readonly decorations: Set<string>;
  _ledgerSeq: number;
  _flags: number;
  _bootBaselines?: number[];
  _bootRouteBaseline?: ReadonlySet<string>;
  _bootRouterSnapshot?: BootRouterSnapshot;
  _bootResiduePoisoned?: boolean;
  _bootInProgress?: boolean;
  _activeBootExtensionName: string | null;
  _telemetryShutdownRegistered: boolean;
  _telemetryObserver?: TelemetryObserver;
  _detachObserveCapabilities?: () => void;
  _lifecycleEpoch: number;
  _readyPromise: Promise<unknown> | null;
  _closePromise: Promise<Error[]> | null;
  _fetchRunner?: UniversalFetchHandler & { dispose?: () => void | Promise<void> };
  _compiledApp?: unknown;
  callback(): (ctx: never) => Promise<void>;
}

function applyApplicationDecoration(
  target: ApplicationBootTarget,
  name: string,
  value: unknown
): void {
  if (target.decorations.has(name)) {
    throw new NextRushError(`Decoration "${name}" already exists on the application`, {
      code: 'DECORATION_ALREADY_EXISTS',
    });
  }
  if (name in target) {
    throw new NextRushError(`Decoration "${name}" collides with an existing Application member`, {
      code: 'DECORATION_COLLISION',
    });
  }
  Object.defineProperty(target, name, {
    value,
    enumerable: true,
    configurable: true,
  });
  target.decorations.add(name);
}

function applySecurityVerdict(
  target: ApplicationBootTarget,
  audit: SecurityAuditCheck,
  seen: Set<SecurityAuditCheck>
): void {
  if (seen.has(audit)) return;
  seen.add(audit);
  const verdict = audit();
  if (verdict.level === 'throw') {
    throw new NextRushError(`[security-boundaries] ${verdict.message}`, {
      code: 'SECURITY_BOUNDARY_VIOLATION',
    });
  }
  if (verdict.level === 'warn') {
    target.logger.warn(`[security-boundaries] ${verdict.message}`);
  }
}

function auditCompiledRoutes(
  target: ApplicationBootTarget,
  routes: readonly CompiledRouteIR[] | undefined,
  seen: Set<SecurityAuditCheck>
): void {
  if (routes === undefined) return;
  for (const route of routes) {
    for (const stage of route.stages) {
      const fn = stage.fn as unknown as Record<symbol, unknown> | undefined;
      const audit = fn?.[SECURITY_AUDIT] as SecurityAuditCheck | undefined;
      if (typeof audit === 'function') {
        applySecurityVerdict(target, audit, seen);
      }
    }
  }
}

function runSecurityAudits(
  target: ApplicationBootTarget,
  precompiledRootRoutes?: readonly CompiledRouteIR[]
): void {
  const seen = new Set<SecurityAuditCheck>();
  for (const audit of target.securityAudits) {
    applySecurityVerdict(target, audit, seen);
  }
  if (precompiledRootRoutes !== undefined) {
    auditCompiledRoutes(target, precompiledRootRoutes, seen);
  } else if (target.router !== undefined && typeof target.router.compileRoutes === 'function') {
    auditCompiledRoutes(target, target.router.compileRoutes(), seen);
  }
  for (const seg of target._segments) {
    if (seg.kind === 'unbaked-mount') {
      const subRouter = seg.router as { compileRoutes?: () => readonly CompiledRouteIR[] } | undefined;
      if (subRouter !== undefined && typeof subRouter.compileRoutes === 'function') {
        auditCompiledRoutes(target, subRouter.compileRoutes(), seen);
      }
    }
  }
}

import { CLASS_REBIND_KEY } from '@nextrush/stage-meta';

interface ExtensionLifecycleState {
  readonly pending: Set<Extension<unknown>>;
  readonly live: Set<Extension<unknown>>;
  readonly destroyed: Set<Extension<unknown>>;
}

const extensionLifecycleStates = new WeakMap<object, ExtensionLifecycleState>();

function extensionLifecycleOf(target: object): ExtensionLifecycleState {
  let state = extensionLifecycleStates.get(target);
  if (state === undefined) {
    state = { pending: new Set(), live: new Set(), destroyed: new Set() };
    extensionLifecycleStates.set(target, state);
  }
  return state;
}

export async function runExtensionTeardown(
  target: object,
  extension: Extension<unknown>,
  ctx: TeardownContext = createUnboundedTeardownContext(),
  ownedCloseHooks?: (() => void | Promise<void>)[]
): Promise<void> {
  const state = extensionLifecycleOf(target);
  if (state.pending.has(extension)) {
    return;
  }
  if (state.destroyed.has(extension)) {
    if (ownedCloseHooks !== undefined) ownedCloseHooks.length = 0;
    return;
  }
  state.live.delete(extension);
  state.destroyed.add(extension);

  const errors: unknown[] = [];
  if (typeof extension.destroy === 'function') {
    try {
      await extension.destroy(ctx);
    } catch (err) {
      errors.push(err);
    }
  }
  if (ownedCloseHooks !== undefined && ownedCloseHooks.length > 0) {
    const hooks = ownedCloseHooks.splice(0, ownedCloseHooks.length);
    for (let i = hooks.length - 1; i >= 0; i--) {
      try {
        await hooks[i]!();
      } catch (err) {
        errors.push(err);
      }
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${String(errors.length)} teardown hooks failed for "${extension.name}"`);
  }
}

export function assertNotPoisoned(target: { readonly _bootResiduePoisoned?: boolean }): void {
  if (target._bootResiduePoisoned === true) {
    throw new NextRushError(
      'Application boot was rolled back after baked mounts were applied to its router; the router still holds routes whose pipeline segments were discarded.',
      {
        code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE',
        fix: 'Create a new application instance and re-register middleware and routers.',
      }
    );
  }
}

function applyPendingBakedMounts(target: ApplicationBootTarget): void {
  const router = target.router;
  if (router === undefined || typeof router.mount !== 'function') return;
  for (let i = 0; i < target._segments.length; i++) {
    const seg = target._segments[i];
    if (seg?.kind !== 'baked-mount' || seg.applied === true) continue;
    const beforeRouteByKey = snapshotRouterRoutes(router, 'app.ready()');
    try {
      mountAsApp(router, seg.mountPath, seg.router, target);
    } catch (err) {
      const d = tryDiffRouterRoutes(router, beforeRouteByKey, 'app.ready()');
      if (d === undefined || d.patterns.length > 0) {
        target._segments[i] = {
          ...seg,
          applied: true,
          patterns: d?.patterns ?? [],
          ...(d?.ordinals !== undefined ? { ordinals: d.ordinals } : {}),
        };
      }
      throw err;
    }
    let delta: ReturnType<typeof diffRouterRoutes>;
    try {
      delta = diffRouterRoutes(router, beforeRouteByKey, 'app.ready()');
    } catch (err) {
      target._segments[i] = { ...seg, applied: true };
      throw err;
    }
    target._segments[i] = {
      ...seg,
      applied: true,
      patterns: delta.patterns,
      ...(delta.ordinals !== undefined ? { ordinals: delta.ordinals } : {}),
    };
  }
}

function finalizeApplicationBoot(
  target: ApplicationBootTarget,
  precompiledRootRoutes?: readonly CompiledRouteIR[]
): number {
  assertNotPoisoned(target);
  let rootRoutes = precompiledRootRoutes;
  const rebindClassRoutes = (target as unknown as Record<symbol, (() => void) | undefined>)[
    CLASS_REBIND_KEY
  ];
  if (typeof rebindClassRoutes === 'function') {
    rebindClassRoutes();
    rootRoutes = undefined;
  }
  applyPendingBakedMounts(target);
  if (target.router && (target._flags & FLAG_ROUTER_MOUNTED) === 0) {
    assertCompilableRouter(target.router, 'app.ready()');
    target._segments.push({ kind: 'root', seq: ++target._ledgerSeq });
    target._flags |= FLAG_ROUTER_MOUNTED;
  }
  if (target.isProduction) {
    runSecurityAudits(target, rootRoutes);
  }
  applyRouterSeal(target, true, rootRoutes);
  target._compiledApp = undefined;
  const wasReady = (target._flags & FLAG_READY) !== 0;
  target._flags |= FLAG_READY;
  if (!wasReady) {
    target._lifecycleEpoch += 1;
  }
  return target._lifecycleEpoch;
}

type SealMode = boolean;

function forEachOwnedRouter(
  target: ApplicationBootTarget,
  visit: (router: ProtocolRouter) => void,
  swallow = false,
  precompiledRootRoutes?: readonly CompiledRouteIR[]
): void {
  const seen = new Set<unknown>();
  const walk = (r: ProtocolRouter | undefined, pre?: readonly CompiledRouteIR[]) => {
    visitRouterTree(r, seen, visit, swallow, pre);
  };
  for (const seg of target._segments) {
    if (seg.kind === 'baked-mount' || seg.kind === 'unbaked-mount') {
      walk(seg.router);
    } else if (seg.kind === 'stage') {
      const rec = seg.middleware as unknown as Record<symbol, unknown>;
      walk(rec[ROUTES_OWNER_KEY] as ProtocolRouter | undefined);
      const owners = rec[ROUTES_OWNERS_KEY];
      if (Array.isArray(owners)) for (const o of owners) walk(o as ProtocolRouter | undefined);
    }
  }
  walk(target.router, precompiledRootRoutes);
}

function applyRouterSeal(
  target: ApplicationBootTarget,
  sealed: SealMode,
  precompiledRootRoutes?: readonly CompiledRouteIR[]
): void {
  const done: ProtocolRouter[] = [];
  const setSeal = (r: ProtocolRouter, s: boolean) => {
    const c = (r as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
      | (() => { seal: (o?: object) => void; unseal: (o?: object) => void })
      | undefined;
    if (typeof c === 'function') {
      const api = c.call(r);
      if (s) {
        api.seal(target);
        done.push(r);
      } else {
        api.unseal(target);
      }
    } else if (s) {
      r.seal?.();
    }
  };
  try {
    forEachOwnedRouter(
      target,
      (r) => {
        setSeal(r, sealed);
      },
      !sealed,
      precompiledRootRoutes
    );
  } catch (err) {
    if (sealed) for (const r of done) setSeal(r, false);
    throw err;
  }
}

function bootStacks(target: ApplicationBootTarget): readonly { length: number }[] {
  return [
    target._segments,
    target.securityAudits,
    target.teardownRegistrations,
    target.extensions,
  ];
}

interface ProtocolRouter {
  readonly seal?: () => unknown;
  readonly compileRoutes?: () => readonly CompiledRouteIR[];
}

function visitRouterTree(
  router: ProtocolRouter | undefined,
  seen: Set<unknown>,
  visit: (owner: ProtocolRouter) => void,
  swallowCompileError = false,
  precompiledRoutes?: readonly CompiledRouteIR[]
): void {
  if (router === undefined || seen.has(router)) return;
  seen.add(router);
  visit(router);
  let routes: readonly CompiledRouteIR[] | undefined = precompiledRoutes;
  if (routes === undefined) {
    try {
      routes = router.compileRoutes?.();
    } catch (err) {
      if (swallowCompileError) return;
      throw err;
    }
  }
  if (routes === undefined) return;
  for (const route of routes) {
    for (const stage of route.stages) {
      const rec = stage.fn as unknown as Record<symbol, unknown> | undefined;
      if (rec === undefined) continue;
      visitRouterTree(
        rec[ROUTES_OWNER_KEY] as ProtocolRouter | undefined,
        seen,
        visit,
        swallowCompileError
      );
      const owners = rec[ROUTES_OWNERS_KEY];
      if (Array.isArray(owners)) {
        for (const owner of owners) {
          visitRouterTree(owner as ProtocolRouter | undefined, seen, visit, swallowCompileError);
        }
      }
    }
  }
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
    [INSPECT_PROVIDER]?: () => {
      data?: { prefix?: unknown; routerMiddleware?: unknown; mounts?: unknown };
    };
  };
  if (
    typeof resettable.reset !== 'function' ||
    typeof resettable.route !== 'function' ||
    typeof resettable.use !== 'function' ||
    typeof resettable[INSPECT_PROVIDER] !== 'function'
  ) {
    return undefined;
  }
  const inspectData = resettable[INSPECT_PROVIDER]().data;
  const rawMw = inspectData?.routerMiddleware;
  const rawMounts = inspectData?.mounts;
  if (!Array.isArray(rawMw) || !Array.isArray(rawMounts)) return undefined;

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
  if (typeof inspectData?.prefix === 'string' && inspectData.prefix.length > 0) {
    return { routes: [], routerMiddleware, bakedMounts, canReplay: false };
  }
  if (bakedMounts.length === 0 && rawMounts.length > 0) {
    return { routes: [], routerMiddleware, bakedMounts, canReplay: false };
  }

  let canReplay = true;
  for (const r of routes) {
    if (r.mountOrdinal !== undefined) {
      if (!bakedOrdinals.has(r.mountOrdinal)) {
        canReplay = false;
        break;
      }
      continue;
    }
    if (r.mountPrefix !== undefined) {
      canReplay = false;
      break;
    }
    if (r.autoHead) continue;
    if (
      r.isAnyMethod === true ||
      r.acceptQuery !== undefined ||
      r.metadata !== undefined ||
      r.groupPrefix !== undefined ||
      r.params.some((p) => p.constraint !== undefined) ||
      r.stages.length <= routerMiddleware.length
    ) {
      canReplay = false;
      break;
    }
  }
  return { routes, routerMiddleware, bakedMounts, canReplay };
}

function routeKeysOf(routes: readonly CompiledRouteIR[]): ReadonlySet<string> {
  return new Set(routes.map((r) => `${r.method} ${r.pattern}`));
}

function saveBootBaselines(
  target: ApplicationBootTarget
): readonly CompiledRouteIR[] | undefined {
  target._bootBaselines = bootStacks(target).map((s) => s.length);
  const r = target.router;
  if (r === undefined) {
    target._bootRouteBaseline = undefined;
    target._bootRouterSnapshot = undefined;
    return undefined;
  }
  const routes = assertCompiledRoutes(r.compileRoutes(), 'app.ready()');
  target._bootRouteBaseline = routeKeysOf(routes);
  const needsSnapshot =
    target.extensions.length > 0 ||
    target._segments.some((s) => s.kind === 'baked-mount' && !s.applied);
  target._bootRouterSnapshot = needsSnapshot
    ? captureBootRouterSnapshot(target, r, routes)
    : undefined;
  return needsSnapshot ? undefined : routes;
}

function currentRouteKeys(target: ApplicationBootTarget): ReadonlySet<string> | undefined {
  return target.router === undefined
    ? undefined
    : routeKeysOf(assertCompiledRoutes(target.router.compileRoutes(), 'app.ready()'));
}

function hasBootRouterDelta(target: ApplicationBootTarget): 'none' | 'delta' | 'corrupt' {
  const baselineSegmentCount = target._bootBaselines?.[0] ?? target._segments.length;
  const baseline = target._bootRouteBaseline;
  if (baseline !== undefined) {
    try {
      const current = currentRouteKeys(target);
      if (current !== undefined) {
        for (const key of current) {
          if (!baseline.has(key)) return 'delta';
        }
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

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const key of a) {
    if (!b.has(key)) return false;
  }
  return true;
}

function safeLogShutdownError(
  target: ApplicationBootTarget,
  message: string,
  err: unknown
): void {
  try {
    target.logger.error(message, err);
  } catch (logErr) {
    // Logger failures must not abort shutdown cleanup.
    if (logErr !== undefined) return;
  }
}

function isBootInProgress(target: ApplicationBootTarget): boolean {
  return target._bootInProgress === true;
}

function tryRestoreBootRouterSnapshot(
  target: ApplicationBootTarget,
  unsealAfterRestore = false
): boolean {
  const router = target.router;
  const snapshot = target._bootRouterSnapshot;
  const baseline = target._bootRouteBaseline;
  if (router === undefined || snapshot === undefined || baseline === undefined || !snapshot.canReplay) {
    return false;
  }
  const replayable = router as unknown as {
    reset: () => void;
    use: (mw: Middleware) => unknown;
    route: (method: HttpMethod, path: string, ...entries: Middleware[]) => unknown;
  };
  let claimedAny = false;
  try {
    replayable.reset();
    for (const mw of snapshot.routerMiddleware) {
      replayable.use(mw);
    }
    for (const r of snapshot.routes) {
      if (r.autoHead || r.mountOrdinal !== undefined) continue;
      const ownEntries = r.stages.slice(snapshot.routerMiddleware.length).map((s) => s.fn);
      replayable.route(r.method, r.pattern, ...ownEntries);
    }
    for (const item of snapshot.bakedMounts) {
      const seg = item.seg;
      if (seg.applied !== true) continue;
      const before = snapshotRouterRoutes(router, 'app.close()');
      for (const prefix of seg.prefixes) {
        claimRoutedRouter(prefix, seg.router, 'app.close()', target);
        claimedAny = true;
      }
      mountAsApp(router, seg.mountPath, seg.router, target);
      const delta = diffRouterRoutes(router, before, 'app.close()');
      target._segments[item.index] = {
        ...seg,
        patterns: delta.patterns,
        ...(delta.ordinals !== undefined ? { ordinals: delta.ordinals } : {}),
      };
    }
    const restored = currentRouteKeys(target);
    const matched = restored !== undefined && setsEqual(restored, baseline);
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

function poisonIfRouterResidue(
  target: ApplicationBootTarget,
  baseline: ReadonlySet<string> | undefined = target._bootRouteBaseline
): void {
  if (baseline === undefined || target._bootResiduePoisoned === true) return;
  try {
    const current = currentRouteKeys(target);
    if (current === undefined) return;
    if (current.size !== baseline.size) {
      target._bootResiduePoisoned = true;
      return;
    }
    for (const key of current) {
      if (!baseline.has(key)) {
        target._bootResiduePoisoned = true;
        return;
      }
    }
  } catch {
    target._bootResiduePoisoned = true;
  }
}

function resetBootStacks(target: ApplicationBootTarget, restoredRouter = false): void {
  const b = target._bootBaselines;
  const tail = b ? target._segments.splice(b[0] ?? target._segments.length) : target._segments;
  const retained: PipelineSegment[] = [];
  for (let i = tail.length - 1; i >= 0; i--) {
    const seg = tail[i];
    if (seg?.kind !== 'baked-mount') continue;
    if (restoredRouter) {
      for (const prefix of seg.prefixes) releaseRoutedRouterClaim(seg.router, target, prefix);
      if (!b) tail.splice(i, 1);
    } else if (b && seg.applied === true) {
      retained.push(seg);
    } else if (seg.claimedDuringBoot === true && seg.applied !== true) {
      for (const prefix of seg.prefixes) releaseRoutedRouterClaim(seg.router, target, prefix);
      if (!b) tail.splice(i, 1);
    }
  }
  if (retained.length > 1) retained.reverse();
  if (!b) return;
  bootStacks(target).forEach((s, i) => {
    const n = b[i] ?? s.length;
    if (s.length > n) s.length = n;
  });
  const extBaseline = b[3] ?? target.extensions.length;
  if (target.extensionNames.size > extBaseline) {
    const liveNames = new Set(target.extensions.map((ext) => ext.name));
    for (const name of target.extensionNames) {
      if (!liveNames.has(name)) target.extensionNames.delete(name);
    }
  }
  target._segments.push(...retained);
  target._bootBaselines = undefined;
  target._bootRouteBaseline = undefined;
  target._bootRouterSnapshot = undefined;
}

function markBootRouterResidueIfNeeded(target: ApplicationBootTarget): void {
  const baselineSegmentCount = target._bootBaselines?.[0] ?? target._segments.length;
  if (
    target._segments
      .slice(baselineSegmentCount)
      .some((seg) => seg.kind === 'baked-mount' && seg.applied === true)
  ) {
    target._bootResiduePoisoned = true;
  }
  poisonIfRouterResidue(target);
}

async function rollbackFailedBoot(
  target: ApplicationBootTarget,
  addedDecorations: readonly string[],
  booted: readonly Extension<unknown>[],
  resetState: boolean,
  failedSetupHooks?: readonly (() => void | Promise<void>)[],
  bootOwnedHooks?: ReadonlyMap<Extension<unknown>, (() => void | Promise<void>)[]>,
): Promise<void> {
  const start = resetState ? 0 : booted.length - 1;
  const ctx = createUnboundedTeardownContext();
  if (failedSetupHooks !== undefined && failedSetupHooks.length > 0) {
    for (let i = failedSetupHooks.length - 1; i >= 0; i--) {
      const hook = failedSetupHooks[i];
      if (typeof hook !== 'function') continue;
      try {
        await hook();
      } catch (err) {
        target.logger.error('Rollback teardown failed:', err);
      }
    }
  }
  const ownedHooksByExt =
    bootOwnedHooks ??
    (() => {
      const map = new Map<Extension<unknown>, (() => void | Promise<void>)[]>();
      for (const reg of target.teardownRegistrations) {
        if (reg.kind === 'extension') {
          map.set(reg.extension, reg.ownedCloseHooks);
        }
      }
      return map;
    })();
  for (let i = booted.length - 1; i >= start; i--) {
    const ext = booted[i];
    if (ext === undefined) continue;
    const ownedHooks = ownedHooksByExt.get(ext);
    if (ext.destroy || (ownedHooks !== undefined && ownedHooks.length > 0)) {
      try {
        await runExtensionTeardown(target, ext, ctx, ownedHooks);
      } catch (err) {
        target.logger.error('Rollback teardown failed:', err);
      }
    }
  }
  if (!resetState) return;
  for (const name of addedDecorations) {
    Reflect.deleteProperty(target, name);
    target.decorations.delete(name);
  }
  markBootRouterResidueIfNeeded(target);
  resetBootStacks(target);
  target._compiledApp = undefined;
  target._flags &= ~(FLAG_ROUTER_MOUNTED | FLAG_READY);
}

export async function runApplicationBoot<TApp extends ApplicationBootTarget>(
  target: TApp
): Promise<TApp> {
  while (target._closePromise !== null) {
    const pending = target._closePromise;
    await pending.then(
      () => undefined,
      () => undefined
    );
    if (target._closePromise === pending) {
      target._closePromise = null;
      break;
    }
  }
  const addedDecorations: string[] = [];
  const booted: Extension<unknown>[] = [];
  const bootOwnedHooks = new Map<Extension<unknown>, (() => void | Promise<void>)[]>();
  let failedSetupHooks: (() => void | Promise<void>)[] | undefined;
  const epoch = target._lifecycleEpoch;
  let activeEpoch = epoch;
  const bootRoutes = saveBootBaselines(target);
  target._bootInProgress = true;

  try {
    validateExtensionNeedsExist(target.extensions, target.extensionNames);

    const setupDone = new Set<string>();

    for (const extension of target.extensions) {
      if (extension.needs) {
        for (const dep of extension.needs) {
          if (!setupDone.has(dep)) {
            throw new NextRushError(
              `Extension "${extension.name}" needs "${dep}", but "${dep}" was not registered before it.`,
              {
                code: 'EXTENSION_ORDER_VIOLATION',
              }
            );
          }
        }
      }

      const ctx: ExtensionContext = {
        app: target,
        logger: target.logger,
        container: target.container,
        env: target.options.env!,
        name: extension.name,
        decorate: (name: string, value: unknown): void => {
          if (target._lifecycleEpoch !== epoch) {
            throw new NextRushError(`Application was closed while extension "${extension.name}" was booting`, {
              code: 'APP_CLOSED_DURING_BOOT',
            });
          }
          applyApplicationDecoration(target, name, value);
          addedDecorations.push(name);
        },
      };

      const lifecycle = extensionLifecycleOf(target);
      lifecycle.pending.add(extension);
      let extOwnedHooks: (() => void | Promise<void>)[] | undefined;
      for (let rIdx = target.teardownRegistrations.length - 1; rIdx >= 0; rIdx--) {
        const reg = target.teardownRegistrations[rIdx];
        if (reg?.kind === 'extension' && reg.extension === extension) {
          extOwnedHooks = reg.ownedCloseHooks;
          bootOwnedHooks.set(extension, extOwnedHooks);
          break;
        }
      }
      const hookBaseline = extOwnedHooks?.length ?? 0;
      const prevActiveExt = target._activeBootExtensionName;
      target._activeBootExtensionName = extension.name;
      try {
        await extension.setup(ctx);
      } catch (err) {
        lifecycle.pending.delete(extension);
        if (extOwnedHooks !== undefined && extOwnedHooks.length > hookBaseline) {
          failedSetupHooks = extOwnedHooks.splice(hookBaseline);
        }
        throw err;
      } finally {
        if (target._lifecycleEpoch === epoch) {
          target._activeBootExtensionName = prevActiveExt;
        }
      }
      lifecycle.pending.delete(extension);
      lifecycle.live.add(extension);
      lifecycle.destroyed.delete(extension);
      booted.push(extension);
      if (target._lifecycleEpoch !== epoch) {
        throw new NextRushError(`Application was closed while extension "${extension.name}" was booting`, {
          code: 'APP_CLOSED_DURING_BOOT',
        });
      }
      setupDone.add(extension.name);
    }

    activeEpoch = finalizeApplicationBoot(target, bootRoutes);
    return target;
  } catch (err: unknown) {
    const resetState = target._lifecycleEpoch === epoch;
    if (resetState || booted.length > 0 || (failedSetupHooks !== undefined && failedSetupHooks.length > 0)) {
      await rollbackFailedBoot(target, addedDecorations, booted, resetState, failedSetupHooks, bootOwnedHooks);
    }
    throw err;
  } finally {
    if (target._lifecycleEpoch === activeEpoch) {
      target._bootInProgress = false;
    }
  }
}

let cachedCoreStreams: WebStreamRunners | undefined;
let loadingCoreStreams: Promise<WebStreamRunners> | undefined;

const loadCoreStreams = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedCoreStreams !== undefined) return cachedCoreStreams;
  if (loadingCoreStreams !== undefined) return loadingCoreStreams;
  const current = import('@nextrush/stream').then(
    (m) => {
      if (loadingCoreStreams === current) {
        cachedCoreStreams = m;
        loadingCoreStreams = undefined;
      }
      return m;
    },
    (err: unknown) => {
      if (loadingCoreStreams === current) {
        loadingCoreStreams = undefined;
      }
      throw err;
    }
  );
  loadingCoreStreams = current;
  return current;
};

export function getOrCreateFetchRunner(target: ApplicationBootTarget): UniversalFetchHandler {
  assertNotPoisoned(target);
  if ((target._flags & FLAG_READY) === 0 && target.extensions.length === 0) {
    const bootRoutes = saveBootBaselines(target);
    finalizeApplicationBoot(target, bootRoutes);
    target._flags |= FLAG_RUNNING;
  }
  const fetchOptions = target.options.fetch;
  return (target._fetchRunner ??= createUniversalFetchHandler(
    target as never,
    fetchOptions?.streamRunners !== undefined
      ? fetchOptions
      : { ...fetchOptions, streamRunners: loadCoreStreams }
  ));
}

function readFetchRunner(
  target: ApplicationBootTarget
): (UniversalFetchHandler & { dispose?: () => void | Promise<void> }) | undefined {
  return target._fetchRunner;
}

export async function runApplicationShutdown(
  target: ApplicationBootTarget,
  options?: CloseOptions
): Promise<Error[]> {
  const shutdownEpoch = ++target._lifecycleEpoch;
  target._flags = (target._flags & ~FLAG_RUNNING) | FLAG_DRAINING;
  let errors: Error[] = [];
  const initialFetchRunner = target._fetchRunner;
  target._fetchRunner = undefined;

  const safeLogError = (message: string, err: unknown): void => {
    safeLogShutdownError(target, message, err);
  };

  const disposeRunner = async (
    runner: UniversalFetchHandler & { dispose?: () => void | Promise<void> }
  ): Promise<void> => {
    try {
      await runner.dispose?.();
    } catch (err) {
      const disposedErr = toError(err);
      errors.push(disposedErr);
      safeLogError('Fetch runner disposal failed during shutdown:', disposedErr);
    }
  };

  try {
    target.logger.info('Application draining: shutdown starting');

    if ((target._flags & FLAG_READY) === 0 && target.extensions.length > 0) {
      target.logger.warn('close() called before ready(): destroying unbooted extensions');
    }

    errors = await runTeardownGraph(target.teardownRegistrations, options);

    for (const error of errors) {
      safeLogError('Teardown unit failed during shutdown:', error);
    }
  } finally {
    const lateFetchRunner = readFetchRunner(target);
    target._fetchRunner = undefined;
    if (typeof initialFetchRunner?.dispose === 'function') {
      await disposeRunner(initialFetchRunner);
    }
    if (
      lateFetchRunner !== undefined &&
      lateFetchRunner !== initialFetchRunner &&
      typeof lateFetchRunner.dispose === 'function'
    ) {
      await disposeRunner(lateFetchRunner);
    }
    target._fetchRunner = undefined;

    target._activeBootExtensionName = null;
    target._flags &= ~(FLAG_READY | FLAG_DRAINING | FLAG_ROUTER_MOUNTED);
    target._readyPromise = null;
    target._compiledApp = undefined;
    if (target._lifecycleEpoch === shutdownEpoch && isBootInProgress(target)) {
      await Promise.resolve();
    }
    if (target._lifecycleEpoch === shutdownEpoch) {
      target._bootInProgress = false;
    }

    for (const name of target.decorations) {
      Reflect.deleteProperty(target, name);
    }
    target.decorations.clear();
    target.extensions.length = 0;
    target.extensionNames.clear();
    target.teardownRegistrations.length = 0;
    extensionLifecycleStates.delete(target);
    target._telemetryShutdownRegistered = false;
    target._telemetryObserver = undefined;
    target._detachObserveCapabilities?.();
    target._detachObserveCapabilities = undefined;
    target.capabilities.delete(OBSERVE_HANDLE_KEY);
    target._compiledApp = undefined;

    applyRouterSeal(target, false);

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

    target._closePromise = null;
  }

  return errors;
}
