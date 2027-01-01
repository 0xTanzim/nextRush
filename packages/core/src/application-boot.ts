import { NextRushError } from '@nextrush/errors';
import { createLazyAls } from '@nextrush/http-codec/als';
import {
  CLASS_REBIND_KEY,
  OBSERVE_HANDLE_KEY,
  ROUTER_SEAL_CONTROL_KEY,
  ROUTES_OWNER_KEY,
  ROUTES_OWNERS_KEY,
  SECURITY_AUDIT,
} from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Container,
  Extension,
  ExtensionContext,
  ExtensionHost,
  Logger,
  Router,
  SecurityAuditCheck,
  TeardownContext,
  TelemetryObserver,
} from '@nextrush/types';
import type { ApplicationOptions } from './application-types';
import type { PipelineSegment } from './compiler/pipeline-segments';
import { assertCompiledRoutes, assertCompilableRouter } from './compiler/router-options';
import {
  diffRouterRoutes,
  mountAsApp,
  releaseRoutedRouterClaim,
  type MountDeltaCollector,
  snapshotRouterRoutes,
  supportsMountDelta,
  tryDiffRouterRoutes,
} from './route-mount';
import {
  FLAG_CLOSED,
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

export interface ExtensionSetupScope {
  readonly target: ApplicationBootTarget;
  readonly extension: Extension<unknown>;
  readonly epoch: number;
  readonly ownedCloseHooks: (() => void | Promise<void>)[];
  readonly hooks: (() => void | Promise<void>)[];
}

export interface RestartableLifecycleHooks {
  readonly onBeforeBoot: (target: ApplicationBootTarget) => readonly CompiledRouteIR[] | undefined;
  readonly onAfterClose: (target: ApplicationBootTarget) => void;
}

const bootSetupAls = createLazyAls<ExtensionSetupScope>();

export function getActiveBootSetupScope(): ExtensionSetupScope | undefined {
  return bootSetupAls.getStore();
}

export function hasActiveBootSetupAls(): boolean {
  return bootSetupAls.isUsed();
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
  _bootRouterSnapshot?: unknown;
  _bootResiduePoisoned?: boolean;
  _bootInProgress?: boolean;
  _restartableHooks?: RestartableLifecycleHooks;
  readonly _bootSetupScopes: ExtensionSetupScope[];
  readonly _extensionOwnedHooks?: Map<Extension<unknown>, (() => void | Promise<void>)[]>;
  readonly _activeBootExtensionName: string | null;
  _telemetryShutdownRegistered: boolean;
  _telemetryObserver?: TelemetryObserver;
  _detachObserveCapabilities?: () => void;
  _lifecycleEpoch: number;
  _readyPromise: Promise<unknown> | null;
  _closePromise: Promise<Error[]> | null;
  _compiledApp?: unknown;
  callback(): (ctx: never) => Promise<void>;
}

export function assertNotClosed(target: { readonly _flags: number }): void {
  if ((target._flags & FLAG_CLOSED) !== 0) {
    throw new NextRushError(
      'Application has been permanently closed and cannot be restarted or reused.',
      {
        status: 500,
        code: 'NR_APP_CLOSED',
        fix: 'Create a new Application with createApp(), or use createRestartableApp() from "@nextrush/core/restartable" when multi-cycle reboot is required.',
      }
    );
  }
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

interface ExtensionLifecycleState {
  readonly pending: Set<Extension<unknown>>;
  readonly destroyed: Set<Extension<unknown>>;
  served?: Promise<void>;
}

const extensionLifecycleStates = new WeakMap<object, ExtensionLifecycleState>();

function extensionLifecycleOf(target: object): ExtensionLifecycleState {
  let state = extensionLifecycleStates.get(target);
  if (state === undefined) {
    state = { pending: new Set(), destroyed: new Set() };
    extensionLifecycleStates.set(target, state);
  }
  return state;
}

export function appNotReadyError(
  method: string,
  detail = 'router unmounted — call await app.ready(), listen(), serve(), or createHandler().'
): NextRushError {
  return new NextRushError(`${method}() called before ready(); ${detail}`, {
    code: 'APP_NOT_READY',
  });
}

export function closedDuringBootError(name: string): NextRushError {
  return new NextRushError(`Application was closed while extension "${name}" was booting`, {
    code: 'APP_CLOSED_DURING_BOOT',
  });
}

export async function runExtensionServeHooks(target: ApplicationBootTarget): Promise<void> {
  if ((target._flags & (FLAG_DRAINING | FLAG_CLOSED)) !== 0) return;
  if ((target._flags & FLAG_READY) === 0) {
    throw appNotReadyError('notifyServed', 'call await app.ready() first.');
  }
  const state = extensionLifecycleOf(target);
  const epoch = target._lifecycleEpoch;
  // Defer so the shared promise is stored before a hook can re-enter notifyServed().
  state.served ??= Promise.resolve().then(async () => {
    for (const extension of target.extensions) {
      if (target._lifecycleEpoch !== epoch) return;
      if (typeof extension.onServe === 'function') await extension.onServe();
    }
  });
  return state.served;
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
    throw new AggregateError(
      errors,
      `${String(errors.length)} teardown hooks failed for "${extension.name}"`
    );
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
  const useDelta = supportsMountDelta(router);
  for (let i = 0; i < target._segments.length; i++) {
    const seg = target._segments[i];
    if (seg?.kind !== 'baked-mount' || seg.applied === true) continue;
    const deltaCollector: MountDeltaCollector | undefined = useDelta
      ? { patterns: [] }
      : undefined;
    const beforeRouteByKey = useDelta ? undefined : snapshotRouterRoutes(router, 'app.ready()');
    try {
      mountAsApp(router, seg.mountPath, seg.router, target, deltaCollector);
    } catch (err) {
      const d = deltaCollector ?? tryDiffRouterRoutes(router, beforeRouteByKey!, 'app.ready()');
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
      delta = deltaCollector ?? diffRouterRoutes(router, beforeRouteByKey!, 'app.ready()');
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
  assertNotClosed(target);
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

export interface ProtocolRouter {
  readonly seal?: () => unknown;
  readonly compileRoutes?: () => readonly CompiledRouteIR[];
  readonly childRouters?: ReadonlySet<ProtocolRouter>;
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
  const trackedChildren = router.childRouters;
  if (trackedChildren !== undefined) {
    for (const child of trackedChildren) {
      visitRouterTree(child, seen, visit, swallowCompileError);
    }
    if (precompiledRoutes === undefined) return;
  }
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

export function applyRouterSeal(
  target: ApplicationBootTarget,
  sealed: boolean,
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

export function bootStacks(target: ApplicationBootTarget): readonly { length: number }[] {
  return [
    target._segments,
    target.securityAudits,
    target.teardownRegistrations,
    target.extensions,
  ];
}

export function routeKeysOf(routes: readonly CompiledRouteIR[]): ReadonlySet<string> {
  return new Set(routes.map((r) => `${r.method} ${r.pattern}`));
}

export function currentRouteKeys(target: ApplicationBootTarget): ReadonlySet<string> | undefined {
  return target.router === undefined
    ? undefined
    : routeKeysOf(assertCompiledRoutes(target.router.compileRoutes(), 'app.ready()'));
}

export function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const key of a) {
    if (!b.has(key)) return false;
  }
  return true;
}

export function safeLogShutdownError(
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

function saveDefaultBootBaselines(
  target: ApplicationBootTarget
): readonly CompiledRouteIR[] | undefined {
  target._bootBaselines = bootStacks(target).map((s) => s.length);
  const r = target.router;
  if (r === undefined) {
    target._bootRouteBaseline = undefined;
    target._bootRouterSnapshot = undefined;
    return undefined;
  }
  const hasExtensionsOrPending =
    target.extensions.length > 0 ||
    target._segments.some((s) => s.kind === 'baked-mount' && !s.applied);
  const hasClassRebind =
    typeof (target as unknown as Record<symbol, unknown>)[CLASS_REBIND_KEY] === 'function';
  if (
    !hasExtensionsOrPending &&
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
  target._bootRouterSnapshot = undefined;
  return hasExtensionsOrPending ? undefined : routes;
}

function poisonIfRouterResidue(
  target: ApplicationBootTarget,
  baseline: ReadonlySet<string> | undefined = target._bootRouteBaseline
): void {
  if (baseline === undefined || target._bootResiduePoisoned === true) return;
  try {
    const current = currentRouteKeys(target);
    if (current !== undefined && !setsEqual(current, baseline)) {
      target._bootResiduePoisoned = true;
    }
  } catch {
    target._bootResiduePoisoned = true;
  }
}

export function resetBootStacks(target: ApplicationBootTarget, restoredRouter = false): void {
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
    const liveExts = new Set(target.extensions);
    const liveNames = new Set(target.extensions.map((ext) => ext.name));
    for (const name of target.extensionNames) {
      if (!liveNames.has(name)) target.extensionNames.delete(name);
    }
    if (target._extensionOwnedHooks !== undefined) {
      for (const ext of target._extensionOwnedHooks.keys()) {
        if (!liveExts.has(ext)) target._extensionOwnedHooks.delete(ext);
      }
    }
  }
  target._segments.push(...retained);
  target._bootBaselines = undefined;
  target._bootRouteBaseline = undefined;
  target._bootRouterSnapshot = undefined;
}

export function markBootRouterResidueIfNeeded(target: ApplicationBootTarget): void {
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
  bootOwnedHooks?: ReadonlyMap<Extension<unknown>, (() => void | Promise<void>)[]>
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
  assertNotClosed(target);
  const addedDecorations: string[] = [];
  const booted: Extension<unknown>[] = [];
  const bootOwnedHooks = new Map<Extension<unknown>, (() => void | Promise<void>)[]>();
  let failedSetupHooks: (() => void | Promise<void>)[] | undefined;
  const epoch = target._lifecycleEpoch;
  let activeEpoch = epoch;
  const bootRoutes =
    target._restartableHooks !== undefined
      ? target._restartableHooks.onBeforeBoot(target)
      : saveDefaultBootBaselines(target);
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

      const lifecycle = extensionLifecycleOf(target);
      lifecycle.pending.add(extension);
      const extOwnedHooks = target._extensionOwnedHooks?.get(extension) ?? [];
      bootOwnedHooks.set(extension, extOwnedHooks);
      const scope: ExtensionSetupScope = {
        target,
        extension,
        epoch,
        ownedCloseHooks: extOwnedHooks,
        hooks: [],
      };
      const ctx: ExtensionContext = {
        app: target,
        logger: target.logger,
        container: target.container,
        env: target.options.env!,
        name: extension.name,
        decorate: (name: string, value: unknown): void => {
          if (target._lifecycleEpoch !== epoch) {
            throw closedDuringBootError(extension.name);
          }
          applyApplicationDecoration(target, name, value);
          addedDecorations.push(name);
        },
      };
      target._bootSetupScopes.push(scope);
      try {
        await bootSetupAls.run(scope, () => extension.setup(ctx));
      } catch (err) {
        lifecycle.pending.delete(extension);
        if (scope.hooks.length > 0) {
          const counts = new Map<() => void | Promise<void>, number>();
          for (const h of scope.hooks) {
            counts.set(h, (counts.get(h) ?? 0) + 1);
          }
          for (let i = extOwnedHooks.length - 1; i >= 0 && counts.size > 0; i--) {
            const hook = extOwnedHooks[i]!;
            const remaining = counts.get(hook);
            if (remaining === undefined) continue;
            extOwnedHooks.splice(i, 1);
            if (remaining === 1) counts.delete(hook);
            else counts.set(hook, remaining - 1);
          }
          failedSetupHooks = scope.hooks.slice();
        }
        throw err;
      } finally {
        const idx = target._bootSetupScopes.lastIndexOf(scope);
        if (idx !== -1) {
          target._bootSetupScopes.splice(idx, 1);
        }
      }
      lifecycle.pending.delete(extension);
      lifecycle.destroyed.delete(extension);
      booted.push(extension);
      if (target._lifecycleEpoch !== epoch) {
        throw closedDuringBootError(extension.name);
      }
      setupDone.add(extension.name);
    }

    activeEpoch = finalizeApplicationBoot(target, bootRoutes);
    return target;
  } catch (err: unknown) {
    const resetState = target._lifecycleEpoch === epoch;
    if (
      resetState ||
      booted.length > 0 ||
      (failedSetupHooks !== undefined && failedSetupHooks.length > 0)
    ) {
      await rollbackFailedBoot(
        target,
        addedDecorations,
        booted,
        resetState,
        failedSetupHooks,
        bootOwnedHooks
      );
    }
    throw err;
  } finally {
    if (target._lifecycleEpoch === activeEpoch) {
      target._bootInProgress = false;
    }
  }
}

function isBootInProgress(target: ApplicationBootTarget): boolean {
  return target._bootInProgress === true;
}

export function trySyncApplicationBoot(target: ApplicationBootTarget): boolean {
  assertNotPoisoned(target);
  if ((target._flags & FLAG_CLOSED) !== 0) return false;
  if ((target._flags & FLAG_READY) !== 0) return true;
  if (
    target.extensions.length > 0 ||
    target._closePromise !== null ||
    target._readyPromise !== null
  ) {
    return false;
  }
  const bootRoutes =
    target._restartableHooks !== undefined
      ? target._restartableHooks.onBeforeBoot(target)
      : saveDefaultBootBaselines(target);
  finalizeApplicationBoot(target, bootRoutes);
  target._flags |= FLAG_RUNNING;
  return true;
}

export async function runApplicationShutdown(
  target: ApplicationBootTarget,
  options?: CloseOptions
): Promise<Error[]> {
  const shutdownEpoch = ++target._lifecycleEpoch;
  target._flags = (target._flags & ~FLAG_RUNNING) | FLAG_DRAINING;
  let errors: Error[] = [];

  const safeLogError = (message: string, err: unknown): void => {
    safeLogShutdownError(target, message, err);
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
    target._bootSetupScopes.length = 0;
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
    target._extensionOwnedHooks?.clear();
    extensionLifecycleStates.delete(target);
    target._telemetryShutdownRegistered = false;
    target._telemetryObserver = undefined;
    target._detachObserveCapabilities?.();
    target._detachObserveCapabilities = undefined;
    target.capabilities.delete(OBSERVE_HANDLE_KEY);
    target._compiledApp = undefined;

    applyRouterSeal(target, false);

    if (target._restartableHooks !== undefined) {
      target._restartableHooks.onAfterClose(target);
    } else {
      target._bootBaselines = undefined;
      target._bootRouteBaseline = undefined;
      target._bootRouterSnapshot = undefined;
      target._flags |= FLAG_CLOSED;
    }

    target._closePromise = null;
  }

  return errors;
}
