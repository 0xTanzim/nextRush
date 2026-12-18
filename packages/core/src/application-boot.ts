import { NextRushError } from '@nextrush/errors';
import { createUniversalFetchHandler, type WebStreamRunners } from '@nextrush/runtime';
import {
  SECURITY_AUDIT,
  ROUTES_OWNER_KEY,
  ROUTES_OWNERS_KEY,
  type CompiledRouteIR,
  type Container,
  type Extension,
  type ExtensionContext,
  type ExtensionHost,
  type Logger,
  type Router,
  type SecurityAuditCheck,
  type UniversalFetchHandler,
} from '@nextrush/types';
import { ROUTER_SEAL_CONTROL_KEY } from '@nextrush/types/symbols';
import type { ApplicationOptions } from './application-types';
import type { PipelineSegment } from './compiler/pipeline-segments';
import { assertCompiledRoutes, assertCompilableRouter } from './compiler/router-options';
import { unsealRoutedRouter } from './route-mount';
import {
  FLAG_DRAINING,
  FLAG_READY,
  FLAG_ROUTER_MOUNTED,
  FLAG_RUNNING,
  runTeardownUnit,
  validateExtensionNeedsExist,
  type CloseOptions,
  type TeardownUnit,
} from './lifecycle';

export interface ApplicationBootTarget extends ExtensionHost {
  readonly logger: Logger;
  readonly options: ApplicationOptions;
  readonly router?: Router;
  readonly container?: Container;
  readonly isProduction: boolean;
  readonly _segments: PipelineSegment[];
  readonly securityAudits: SecurityAuditCheck[];
  readonly extensions: Extension<unknown>[];
  readonly extensionNames: Set<string>;
  readonly teardownUnits: TeardownUnit[];
  readonly decorations: Set<string>;
  _ledgerSeq: number;
  _flags: number;
  _bootBaselines?: number[];
  _bootRouteBaseline?: ReadonlySet<string>;
  _bootResiduePoisoned?: boolean;
  _bootInProgress?: boolean;
  _lifecycleEpoch: number;
  _readyPromise: Promise<unknown> | null;
  _closePromise: Promise<Error[]> | null;
  _fetchRunner?: UniversalFetchHandler;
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

function runSecurityAudits(target: ApplicationBootTarget): void {
  const seen = new Set<SecurityAuditCheck>();
  for (const audit of target.securityAudits) {
    applySecurityVerdict(target, audit, seen);
  }
  if (target.router !== undefined && typeof target.router.compileRoutes === 'function') {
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

import { CLASS_REBIND_KEY } from '@nextrush/types/symbols';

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

export function runExtensionTeardown(
  target: object,
  extension: Extension<unknown>,
  _options?: CloseOptions
): void | Promise<void> {
  const state = extensionLifecycleOf(target);
  if (state.pending.has(extension) || state.destroyed.has(extension)) return;
  state.live.delete(extension);
  state.destroyed.add(extension);
  return extension.destroy?.();
}

export function bootResidueError(): NextRushError {
  return new NextRushError(
    'Application boot was rolled back after baked mounts were applied to its router; the router still holds routes whose pipeline segments were discarded.',
    {
      code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE',
      fix: 'Create a new application instance and re-register middleware and routers.',
    }
  );
}

function applyPendingBakedMounts(target: ApplicationBootTarget): void {
  const router = target.router;
  if (router === undefined || typeof router.mount !== 'function') return;
  for (let i = 0; i < target._segments.length; i++) {
    const seg = target._segments[i];
    if (seg?.kind !== 'baked-mount' || seg.applied === true) continue;
    const beforeRouteByKey = new Map(
      assertCompiledRoutes(router.compileRoutes(), 'app.ready()').map((r) => [
        `${r.method} ${r.pattern}`,
        {
          mountOrdinal: r.mountOrdinal,
          mountPrefix: r.mountPrefix,
          autoHead: r.autoHead,
          handler: r.handler,
        },
      ])
    );
    router.mount(seg.mountPath, seg.router);
    const patterns: string[] = [];
    const ordinalSet = new Set<number>();
    for (const r of assertCompiledRoutes(router.compileRoutes(), 'app.ready()')) {
      const prev = beforeRouteByKey.get(`${r.method} ${r.pattern}`);
      if (
        prev !== undefined &&
        prev.mountOrdinal === r.mountOrdinal &&
        prev.mountPrefix === r.mountPrefix &&
        prev.autoHead === r.autoHead &&
        prev.handler === r.handler
      ) {
        continue;
      }
      patterns.push(`${r.method} ${r.pattern}`);
      if (r.mountOrdinal !== undefined) ordinalSet.add(r.mountOrdinal);
    }
    target._segments[i] = {
      ...seg,
      applied: true,
      patterns,
      ...(ordinalSet.size > 0 ? { ordinals: [...ordinalSet] } : {}),
    };
  }
}

export function finalizeApplicationBoot(target: ApplicationBootTarget): void {
  if (target._bootResiduePoisoned === true) throw bootResidueError();
  const rebindClassRoutes = (target as unknown as Record<symbol, (() => void) | undefined>)[
    CLASS_REBIND_KEY
  ];
  if (typeof rebindClassRoutes === 'function') {
    rebindClassRoutes();
  }
  applyPendingBakedMounts(target);
  if (target.router && (target._flags & FLAG_ROUTER_MOUNTED) === 0) {
    assertCompilableRouter(target.router, 'app.ready()');
    target._segments.push({ kind: 'root', seq: ++target._ledgerSeq });
    target._flags |= FLAG_ROUTER_MOUNTED;
  }
  if (target.isProduction) {
    runSecurityAudits(target);
  }
  applyRouterSeal(target, true);
  target._compiledApp = undefined;
  target._flags |= FLAG_READY;
}

type SealMode = boolean;

function forEachOwnedRouter(
  target: ApplicationBootTarget,
  visit: (router: ProtocolRouter) => void
): void {
  const seen = new Set<unknown>();
  visitRouterTree(target.router, seen, visit);
  for (const seg of target._segments) {
    if (seg.kind === 'baked-mount' || seg.kind === 'unbaked-mount') {
      visitRouterTree(seg.router, seen, visit);
    } else if (seg.kind === 'stage') {
      const rec = seg.middleware as unknown as Record<symbol, unknown>;
      visitRouterTree(rec[ROUTES_OWNER_KEY] as ProtocolRouter | undefined, seen, visit);
      const owners = rec[ROUTES_OWNERS_KEY];
      if (Array.isArray(owners)) {
        for (const owner of owners) {
          visitRouterTree(owner as ProtocolRouter | undefined, seen, visit);
        }
      }
    }
  }
}

function applyRouterSeal(target: ApplicationBootTarget, sealed: SealMode): void {
  forEachOwnedRouter(target, (router) => {
    const control = (router as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
      | (() => { seal: () => void; unseal: () => void })
      | undefined;
    if (typeof control === 'function') {
      const api = control.call(router);
      if (sealed) api.seal();
      else api.unseal();
    } else if (sealed) {
      router.seal?.();
    }
  });
}

function bootStacks(target: ApplicationBootTarget): readonly { length: number }[] {
  return [
    target._segments,
    target.securityAudits,
    target.teardownUnits,
  ];
}

interface ProtocolRouter {
  readonly seal?: () => unknown;
  readonly compileRoutes?: () => readonly CompiledRouteIR[];
}

function visitRouterTree(
  router: ProtocolRouter | undefined,
  seen: Set<unknown>,
  visit: (owner: ProtocolRouter) => void
): void {
  if (router === undefined || seen.has(router)) return;
  seen.add(router);
  visit(router);
  const routes = router.compileRoutes?.();
  if (routes === undefined) return;
  for (const route of routes) {
    for (const stage of route.stages) {
      const rec = stage.fn as unknown as Record<symbol, unknown> | undefined;
      if (rec === undefined) continue;
      visitRouterTree(rec[ROUTES_OWNER_KEY] as ProtocolRouter | undefined, seen, visit);
      const owners = rec[ROUTES_OWNERS_KEY];
      if (Array.isArray(owners)) {
        for (const owner of owners) {
          visitRouterTree(owner as ProtocolRouter | undefined, seen, visit);
        }
      }
    }
  }
}

function saveBootBaselines(target: ApplicationBootTarget): void {
  target._bootBaselines = bootStacks(target).map((s) => s.length);
  target._bootRouteBaseline = currentRouteKeys(target);
}

function currentRouteKeys(target: ApplicationBootTarget): ReadonlySet<string> | undefined {
  if (target.router === undefined) return undefined;
  return new Set(
    assertCompiledRoutes(target.router.compileRoutes(), 'app.ready()').map(
      (r) => `${r.method} ${r.pattern}`
    )
  );
}

function poisonIfRouterResidue(
  target: ApplicationBootTarget,
  baseline: ReadonlySet<string> | undefined = target._bootRouteBaseline
): void {
  if (baseline === undefined || target._bootResiduePoisoned === true) return;
  try {
    const current = currentRouteKeys(target);
    if (current === undefined) return;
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

function resetBootStacks(target: ApplicationBootTarget): void {
  const b = target._bootBaselines;
  if (!b) return;
  const baselineSegmentCount = b[0] ?? target._segments.length;
  for (let i = baselineSegmentCount; i < target._segments.length; i++) {
    const seg = target._segments[i];
    if (
      seg?.kind === 'baked-mount' &&
      seg.claimedDuringBoot === true &&
      seg.applied !== true &&
      target._bootResiduePoisoned !== true
    ) {
      unsealRoutedRouter(seg.router);
    }
  }
  bootStacks(target).forEach((s, i) => {
    const n = b[i] ?? s.length;
    if (s.length > n) s.length = n;
  });
  target._bootBaselines = undefined;
  target._bootRouteBaseline = undefined;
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
): Promise<void> {
  const start = resetState ? 0 : booted.length - 1;
  for (let i = booted.length - 1; i >= start; i--) {
    const ext = booted[i];
    if (ext?.destroy) {
      try {
        await runExtensionTeardown(target, ext);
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
  const addedDecorations: string[] = [];
  const booted: Extension<unknown>[] = [];
  const epoch = target._lifecycleEpoch;
  saveBootBaselines(target);
  const bootRouteBaseline = target._bootRouteBaseline;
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
          applyApplicationDecoration(target, name, value);
          addedDecorations.push(name);
        },
      };

      const lifecycle = extensionLifecycleOf(target);
      lifecycle.pending.add(extension);
      try {
        await extension.setup(ctx);
      } catch (err) {
        lifecycle.pending.delete(extension);
        throw err;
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

    finalizeApplicationBoot(target);
    target._bootInProgress = false;
    return target;
  } catch (err: unknown) {
    const resetState = target._lifecycleEpoch === epoch || target._bootBaselines === undefined;
    if (resetState || booted.length > 0) {
      await rollbackFailedBoot(target, addedDecorations, booted, resetState);
    }
    if (
      target._lifecycleEpoch !== epoch &&
      (target._flags & FLAG_READY) === 0 &&
      target._readyPromise === null
    ) {
      poisonIfRouterResidue(target, bootRouteBaseline);
    }
    target._bootInProgress = false;
    throw err;
  }
}

let cachedCoreStreams: WebStreamRunners | undefined;
let loadingCoreStreams: Promise<WebStreamRunners> | undefined;

const loadCoreStreams = (): WebStreamRunners | Promise<WebStreamRunners> =>
  cachedCoreStreams ??
  (loadingCoreStreams ??= import('@nextrush/stream').then((m) => (cachedCoreStreams = m)));

export function getOrCreateFetchRunner(target: ApplicationBootTarget): UniversalFetchHandler {
  if ((target._flags & FLAG_READY) === 0 && target.extensions.length === 0) {
    saveBootBaselines(target);
    finalizeApplicationBoot(target);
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

export async function runApplicationShutdown(
  target: ApplicationBootTarget,
  options?: CloseOptions
): Promise<Error[]> {
  target._lifecycleEpoch += 1;
  target._flags = (target._flags & ~FLAG_RUNNING) | FLAG_DRAINING;
  target.logger.info('Application draining: shutdown starting');

  if ((target._flags & FLAG_READY) === 0 && target.extensions.length > 0) {
    target.logger.warn('close() called before ready(): destroying unbooted extensions');
  }

  const units = [...target.teardownUnits].reverse();

  const errors = (
    await Promise.all(units.map((unit) => runTeardownUnit(unit, options?.timeout)))
  ).filter((e): e is Error => e !== null);

  for (const error of errors) {
    target.logger.error('Teardown unit failed during shutdown:', error);
  }

  for (const name of target.decorations) {
    Reflect.deleteProperty(target, name);
  }
  target.decorations.clear();
  target.extensions.length = 0;
  target.extensionNames.clear();
  target.teardownUnits.length = 0;
  target._flags &= ~(FLAG_READY | FLAG_DRAINING | FLAG_ROUTER_MOUNTED);
  target._readyPromise = null;
  target._closePromise = null;
  target._fetchRunner = undefined;
  target._compiledApp = undefined;

  applyRouterSeal(target, false);

  markBootRouterResidueIfNeeded(target);
  resetBootStacks(target);

  return errors;
}
