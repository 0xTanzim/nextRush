import { NextRushError } from '@nextrush/errors';
import { createUniversalFetchHandler, type WebStreamRunners } from '@nextrush/runtime';
import type {
  Container,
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
  readonly securityAudits: SecurityAuditCheck[];
  readonly extensions: Extension<unknown>[];
  readonly extensionNames: Set<string>;
  readonly teardownUnits: TeardownUnit[];
  readonly decorations: Set<string>;
  _flags: number;
  _stackBaseline: number;
  _lifecycleEpoch: number;
  _rootRoutesMiddleware: Middleware | undefined;
  _readyPromise: Promise<unknown> | null;
  _closePromise: Promise<Error[]> | null;
  _fetchRunner?: UniversalFetchHandler;
  callback(): (ctx: never) => Promise<void>;
}

export function applyApplicationDecoration(
  target: ApplicationBootTarget,
  name: string,
  value: unknown
): void {
  if (target.decorations.has(name)) {
    throw new NextRushError(`Decoration "${name}" already exists on the application`, {
      code: 'DECORATION_ALREADY_EXISTS',
      fix: `Choose a unique decoration name or check app.hasDecorator("${name}") before registering.`,
    });
  }
  if (name in target) {
    throw new NextRushError(`Decoration "${name}" collides with an existing Application member`, {
      code: 'DECORATION_COLLISION',
      fix: `Rename the decoration "${name}" so it does not shadow an existing Application property.`,
    });
  }
  Object.defineProperty(target, name, {
    value,
    enumerable: true,
    writable: false,
    configurable: true,
  });
  target.decorations.add(name);
}

function runSecurityAudits(target: ApplicationBootTarget): void {
  for (const audit of target.securityAudits) {
    const verdict = audit();
    if (verdict.level === 'ok') {
      continue;
    }
    if (verdict.level === 'throw') {
      throw new NextRushError(`[security-boundaries] ${verdict.message}`, {
        code: 'SECURITY_BOUNDARY_VIOLATION',
        fix: verdict.message,
      });
    }
    target.logger.warn(`[security-boundaries] ${verdict.message}`);
  }
}

const CLASS_REBIND_KEY = Symbol.for('nr.classRebind');

export function finalizeApplicationBoot(target: ApplicationBootTarget): void {
  const rebindClassRoutes = (target as unknown as Record<symbol, (() => void) | undefined>)[CLASS_REBIND_KEY];
  if (typeof rebindClassRoutes === 'function') {
    rebindClassRoutes();
  }
  if (target.router && (target._flags & FLAG_ROUTER_MOUNTED) === 0) {
    const rootMiddleware = target.router.routes();
    target._rootRoutesMiddleware = rootMiddleware;
    target.middlewareStack.push(rootMiddleware);
    target._flags |= FLAG_ROUTER_MOUNTED;
  }
  if (target.isProduction) {
    runSecurityAudits(target);
  }
  target._flags |= FLAG_READY;
}

function rollbackFailedBoot(
  target: ApplicationBootTarget,
  addedDecorations: readonly string[],
  initialStackLength: number
): void {
  for (const name of addedDecorations) {
    Reflect.deleteProperty(target, name);
    target.decorations.delete(name);
  }
  target.middlewareStack.length = initialStackLength;
  target._flags &= ~(FLAG_ROUTER_MOUNTED | FLAG_READY);
  dropRootIfUnmounted(target);
  target._stackBaseline = -1;
}

function dropRootIfUnmounted(target: ApplicationBootTarget): void {
  const root = target._rootRoutesMiddleware;
  if (root !== undefined && !target.middlewareStack.includes(root)) {
    target._rootRoutesMiddleware = undefined;
  }
}

export async function runApplicationBoot<TApp extends ApplicationBootTarget>(
  target: TApp
): Promise<TApp> {
  const addedDecorations: string[] = [];
  const initialStackLength = target.middlewareStack.length;
  const epoch = target._lifecycleEpoch;
  target._stackBaseline = initialStackLength;

  try {
    validateExtensionNeedsExist(target.extensions);

    const setupDone = new Set<string>();

    for (const extension of target.extensions) {
      if (extension.needs) {
        for (const dep of extension.needs) {
          if (!setupDone.has(dep)) {
            throw new NextRushError(
              `Extension "${extension.name}" needs "${dep}", but "${dep}" was not registered before it.`,
              {
                code: 'EXTENSION_ORDER_VIOLATION',
                fix: `Register extension "${dep}" with app.extend() before "${extension.name}".`,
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

      await extension.setup(ctx);
      if (target._lifecycleEpoch !== epoch) {
        throw new NextRushError(`Application was closed while extension "${extension.name}" was booting`, {
          code: 'APP_CLOSED_DURING_BOOT',
          fix: 'Await app.ready() before calling app.close().',
        });
      }
      setupDone.add(extension.name);
    }

    finalizeApplicationBoot(target);
    return target;
  } catch (err: unknown) {
    if (target._lifecycleEpoch === epoch || target._stackBaseline < 0) {
      rollbackFailedBoot(target, addedDecorations, initialStackLength);
    }
    throw err;
  }
}

let cachedCoreStreams: WebStreamRunners | undefined;
let loadingCoreStreams: Promise<WebStreamRunners> | undefined;

const loadCoreStreams = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedCoreStreams !== undefined) return cachedCoreStreams;
  if (loadingCoreStreams !== undefined) return loadingCoreStreams;
  loadingCoreStreams = import('@nextrush/stream').then((m) => {
    cachedCoreStreams = {
      runTextStream: m.runTextStream,
      runSSEStream: m.runSSEStream,
      runNDJSONStream: m.runNDJSONStream,
    };
    return cachedCoreStreams;
  });
  return loadingCoreStreams;
};

export function getOrCreateFetchRunner(target: ApplicationBootTarget): UniversalFetchHandler {
  if ((target._flags & FLAG_READY) === 0 && target.extensions.length === 0) {
    target._stackBaseline = target.middlewareStack.length;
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

  const timeoutMs = options?.timeout;
  const units = [...target.teardownUnits].reverse();

  const errors = (
    await Promise.all(units.map((unit) => runTeardownUnit(unit, timeoutMs)))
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
  target._flags &= ~(FLAG_READY | FLAG_DRAINING);
  target._readyPromise = null;
  target._closePromise = null;
  target._fetchRunner = undefined;

  if (target._stackBaseline >= 0) {
    if (target.middlewareStack.length > target._stackBaseline) {
      target.middlewareStack.length = target._stackBaseline;
    }
    target._stackBaseline = -1;
  }
  target._flags &= ~FLAG_ROUTER_MOUNTED;
  dropRootIfUnmounted(target);

  return errors;
}
