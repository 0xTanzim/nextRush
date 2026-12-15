import { NextRushError } from '@nextrush/errors';
import { createUniversalFetchHandler, type WebStreamRunners } from '@nextrush/runtime';
import type {
  Container,
  Context,
  Extension,
  ExtensionContext,
  ExtensionHost,
  Logger,
  Middleware,
  Router,
  SecurityAuditCheck,
  UniversalFetchHandler,
} from '@nextrush/types';
import type { ApplicationOptions } from './application-types';
import { createStructuralMatcher, matchingOptionsOf } from './compiler/structural-matcher';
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
  readonly middlewareStack: Middleware[];
  readonly _mwLedger: import('@nextrush/types').MiddlewareIdentity[];
  readonly _mountLedger: import('./ax-ledger').ApplicationMountRecord[];
  readonly securityAudits: SecurityAuditCheck[];
  readonly extensions: Extension<unknown>[];
  readonly extensionNames: Set<string>;
  readonly teardownUnits: TeardownUnit[];
  readonly decorations: Set<string>;
  _flags: number;
  _bootBaselines?: number[];
  _lifecycleEpoch: number;
  _rootRoutesMiddleware: Middleware | undefined;
  _mountGuardSpecs: {
    readonly index: number;
    readonly prefixes: readonly string[];
    readonly patterns?: readonly string[];
    readonly ordinals?: readonly number[];
  }[];
  _mountGuardMiddlewareS: Middleware[];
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

function runSecurityAudits(target: ApplicationBootTarget): void {
  for (const audit of target.securityAudits) {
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
}

const CLASS_REBIND_KEY = Symbol.for('nr.classRebind');
const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');
export const MOUNT_GUARD_OWNERSHIP_KEY = Symbol.for('nr.mountGuardOwnership');

export interface MountGuardSpec {
  readonly index: number;
  readonly prefixes: readonly string[];
  readonly patterns?: readonly string[];
  readonly ordinals?: readonly number[];
}

export interface MountOwnershipRoute {
  readonly id?: number;
  readonly method: string;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly mountOrdinal?: number;
}

export interface MountOwnershipAssignment {
  readonly spec: MountGuardSpec;
  readonly patterns: ReadonlySet<string> | undefined;
  readonly routeIds: ReadonlySet<number>;
}

interface MountMatcher {
  match(
    method: Context['method'],
    path: string
  ): { route: { method: string; pattern: string; mountPrefix?: string } } | null;
}

export function matchesFoldedMountPrefix(
  hitPrefix: string | undefined,
  foldedPrefixes: readonly string[],
  allowRootWildcard = true
): boolean {
  if (hitPrefix === undefined) return false;
  for (const p of foldedPrefixes) {
    if (p === '/') {
      if (allowRootWildcard || hitPrefix === '/') return true;
    } else if (hitPrefix === p || hitPrefix.startsWith(`${p}/`)) {
      return true;
    }
  }
  return false;
}

export function assignMountOwnership(
  routes: readonly MountOwnershipRoute[],
  specs: readonly MountGuardSpec[],
  maxIndex = Number.POSITIVE_INFINITY
): MountOwnershipAssignment[] {
  const assigned = new Set<string>();
  const explicitlyClaimed = new Set<string>();
  const allSpecPatterns = new Set<string>();
  const lastClaimSpecIndex = new Map<string, number>();
  const hasOrdinals = routes.some((r) => r.mountOrdinal !== undefined);

  const routeByKey = new Map<string, MountOwnershipRoute>();
  for (const route of routes) {
    routeByKey.set(`${route.method} ${route.pattern}`, route);
  }

  let ordinalCursor = 0;
  const specOrdinals: Set<number>[] = [];
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    const ordinals = new Set<number>();
    if (spec.index <= maxIndex) {
      if (spec.ordinals !== undefined) {
        for (const ord of spec.ordinals) ordinals.add(ord);
        if (spec.ordinals.length > 0) {
          ordinalCursor = Math.max(ordinalCursor, ...spec.ordinals) + 1;
        }
      } else if (spec.patterns === undefined || spec.patterns.length > 0) {
        for (const _prefix of spec.prefixes) ordinals.add(ordinalCursor++);
      }
      if (spec.patterns !== undefined) {
        for (const key of spec.patterns) {
          allSpecPatterns.add(key);
          lastClaimSpecIndex.set(key, si);
        }
      }
    }
    specOrdinals.push(ordinals);
  }

  const specResolvedKeys = new Array<string[] | undefined>(specs.length);
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    if (spec.patterns !== undefined) {
      const ordinals = specOrdinals[si]!;
      const foldedPrefixes = spec.prefixes.map((p) => p.toLowerCase());
      const resolved: string[] = [];
      for (const key of spec.patterns) {
        if (lastClaimSpecIndex.get(key) !== si) continue;
        const route = routeByKey.get(key);
        if (route === undefined || !matchesFoldedMountPrefix(route.mountPrefix?.toLowerCase(), foldedPrefixes)) {
          continue;
        }
        if (
          spec.ordinals !== undefined &&
          spec.ordinals.length > 0 &&
          (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal))
        ) {
          continue;
        }
        if (hasOrdinals && route.mountOrdinal !== undefined && !ordinals.has(route.mountOrdinal)) {
          continue;
        }
        explicitlyClaimed.add(key);
        resolved.push(key);
      }
      specResolvedKeys[si] = resolved;
    }
  }

  const assignments: MountOwnershipAssignment[] = [];

  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si]!;
    if (spec.index > maxIndex) continue;
    const foldedPrefixes = spec.prefixes.map((p) => p.toLowerCase());
    const ordinals = specOrdinals[si]!;
    const patterns = new Set<string>();
    const routeIds = new Set<number>();
    const resolvedKeys = specResolvedKeys[si];

    if (resolvedKeys !== undefined) {
      for (const key of resolvedKeys) {
        assigned.add(key);
        patterns.add(key);
        const id = routeByKey.get(key)?.id;
        if (id !== undefined) routeIds.add(id);
      }
      if (hasOrdinals) {
        for (const route of routes) {
          const key = `${route.method} ${route.pattern}`;
          if (assigned.has(key) || explicitlyClaimed.has(key) || !allSpecPatterns.has(key)) {
            continue;
          }
          if (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal)) continue;
          assigned.add(key);
          patterns.add(key);
          if (route.id !== undefined) routeIds.add(route.id);
        }
      }
    } else {
      const allowRootWildcard = spec.patterns === undefined;
      for (const route of routes) {
        const key = `${route.method} ${route.pattern}`;
        if (assigned.has(key) || explicitlyClaimed.has(key)) continue;
        if (hasOrdinals) {
          if (route.mountOrdinal === undefined || !ordinals.has(route.mountOrdinal)) continue;
        } else {
          if (
            !matchesFoldedMountPrefix(
              route.mountPrefix?.toLowerCase(),
              foldedPrefixes,
              allowRootWildcard
            )
          ) {
            continue;
          }
        }
        assigned.add(key);
        patterns.add(key);
        if (route.id !== undefined) routeIds.add(route.id);
      }
    }

    assignments.push({ spec, patterns, routeIds });
  }

  return assignments;
}

function createMountGuard(
  prefixes: readonly string[],
  rootMiddleware: Middleware,
  matcher: MountMatcher | undefined,
  ownership: MountOwnershipAssignment
): Middleware {
  const patterns = ownership.patterns;
  const folded = prefixes.map((p) => p.toLowerCase());
  const guard: Middleware = (ctx: Context, next?: () => Promise<void>) => {
    if (patterns?.size === 0 && matcher === undefined) {
      return next !== undefined ? next() : Promise.resolve();
    }
    if (matcher !== undefined) {
      const hit = matcher.match(ctx.method, ctx.path);
      if (patterns !== undefined) {
        if (hit === null || !patterns.has(`${hit.route.method} ${hit.route.pattern}`)) {
          return next !== undefined ? next() : Promise.resolve();
        }
        return rootMiddleware(ctx, next as () => Promise<void>);
      }
      const hitPrefix = hit === null ? undefined : hit.route.mountPrefix?.toLowerCase();
      if (!matchesFoldedMountPrefix(hitPrefix, folded)) {
        return next !== undefined ? next() : Promise.resolve();
      }
      return rootMiddleware(ctx, next as () => Promise<void>);
    }
    const path = ctx.path.toLowerCase().replace(/\/{2,}/g, '/');
    for (const prefix of folded) {
      if (prefix === '/' || path === prefix || path.startsWith(`${prefix}/`)) {
        return rootMiddleware(ctx, next as () => Promise<void>);
      }
    }
    return next !== undefined ? next() : Promise.resolve();
  };
  (guard as unknown as Record<symbol, unknown>)[ROUTER_DIRECT_DISPATCH] = true;
  (guard as unknown as Record<symbol, unknown>)[MOUNT_GUARD_OWNERSHIP_KEY] = ownership;
  if (prefixes.length > 0) {
    (guard as unknown as Record<symbol, readonly string[]>)[Symbol.for('nr.mountGuardPrefix')] =
      prefixes;
  }
  return guard;
}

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

export function finalizeApplicationBoot(target: ApplicationBootTarget): void {
  const rebindClassRoutes = (target as unknown as Record<symbol, (() => void) | undefined>)[CLASS_REBIND_KEY];
  if (typeof rebindClassRoutes === 'function') {
    rebindClassRoutes();
  }
  if (target.router && (target._flags & FLAG_ROUTER_MOUNTED) === 0) {
    const rootMiddleware = target.router.routes();
    target._rootRoutesMiddleware = rootMiddleware;
    const specs = target._mountGuardSpecs;
    if (specs.length > 0 && typeof target.router.compileRoutes === 'function') {
      const routes = target.router.compileRoutes();
      if (routes.some((r) => r.mountPrefix !== undefined)) {
        const matcher =
          typeof target.router.compileMatcher === 'function'
            ? target.router.compileMatcher(routes)
            : createStructuralMatcher(routes, matchingOptionsOf(target.router));
        const assignments = assignMountOwnership(
          routes,
          specs,
          target.middlewareStack.length
        );
        let offset = 0;
        for (const assignment of assignments) {
          const spec = assignment.spec;
          const guard = createMountGuard(spec.prefixes, rootMiddleware, matcher, assignment);
          target.middlewareStack.splice(spec.index + offset, 0, guard);
          target._mountGuardMiddlewareS.push(guard);
          offset++;
        }
      }
    }
    target.middlewareStack.push(rootMiddleware);
    target._flags |= FLAG_ROUTER_MOUNTED;
  }
  if (target.isProduction) {
    runSecurityAudits(target);
  }
  if (target.router && (target._flags & FLAG_ROUTER_MOUNTED) !== 0) {
    target.router.seal?.();
    for (const mount of target._mountLedger) {
      (mount.router as { seal?: () => unknown }).seal?.();
    }
  }
  target._flags |= FLAG_READY;
}

function bootStacks(target: ApplicationBootTarget): readonly { length: number }[] {
  return [
    target.middlewareStack,
    target._mwLedger,
    target._mountLedger,
    target.securityAudits,
    target.teardownUnits,
  ];
}

function saveBootBaselines(target: ApplicationBootTarget): void {
  target._bootBaselines = bootStacks(target).map((s) => s.length);
}

function resetBootStacks(target: ApplicationBootTarget): void {
  const b = target._bootBaselines;
  if (!b) return;
  bootStacks(target).forEach((s, i) => {
    const n = b[i] ?? s.length;
    if (s.length > n) s.length = n;
  });
  target._bootBaselines = undefined;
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
  dropRootIfUnmounted(target);
  resetBootStacks(target);
  dropRootIfUnmounted(target);
  target._flags &= ~(FLAG_ROUTER_MOUNTED | FLAG_READY);
}

function dropRootIfUnmounted(target: ApplicationBootTarget): void {
  const guards = target._mountGuardMiddlewareS;
  for (let i = guards.length - 1; i >= 0; i--) {
    const idx = target.middlewareStack.indexOf(guards[i]!);
    if (idx !== -1) target.middlewareStack.splice(idx, 1);
  }
  guards.length = 0;
  const root = target._rootRoutesMiddleware;
  if (root !== undefined && !target.middlewareStack.includes(root)) {
    target._rootRoutesMiddleware = undefined;
  }
}

export async function runApplicationBoot<TApp extends ApplicationBootTarget>(
  target: TApp
): Promise<TApp> {
  const addedDecorations: string[] = [];
  const booted: Extension<unknown>[] = [];
  const epoch = target._lifecycleEpoch;
  saveBootBaselines(target);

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
    return target;
  } catch (err: unknown) {
    const resetState = target._lifecycleEpoch === epoch || target._bootBaselines === undefined;
    if (resetState || booted.length > 0) {
      await rollbackFailedBoot(target, addedDecorations, booted, resetState);
    }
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

  dropRootIfUnmounted(target);
  resetBootStacks(target);
  dropRootIfUnmounted(target);

  return errors;
}
