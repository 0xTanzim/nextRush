/**
 * @nextrush/core - Application Boot, Decoration & Shutdown Orchestration
 *
 * Extracted from `application.ts` to keep core modules cohesive (<= 300 LOC)
 * and isolate boot/teardown lifecycle complexity from request dispatch.
 *
 * @packageDocumentation
 * @internal
 */

import { createUniversalFetchHandler } from '@nextrush/runtime';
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
import { runTeardownUnit, validateExtensionNeedsExist, type CloseOptions, type TeardownUnit } from './lifecycle';

/**
 * Internal structural view of `Application` needed by boot and teardown helpers.
 * Avoids duplicating state while keeping field ownership on `Application`.
 *
 * @internal
 */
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
  _isRunning: boolean;
  _isReady: boolean;
  _routerMounted: boolean;
  _rootRoutesMiddleware: Middleware | undefined;
  _readyPromise: Promise<unknown> | null;
  _closePromise: Promise<Error[]> | null;
  _closeStarted: boolean;
  _fetchRunner?: UniversalFetchHandler;
  callback(): (ctx: never) => Promise<void>;
}

/**
 * Attach a value to `target` under `name` while checking collision invariants.
 *
 * @internal
 */
export function applyApplicationDecoration(
  target: ApplicationBootTarget,
  name: string,
  value: unknown
): void {
  if (target.decorations.has(name)) {
    throw new Error(`Decoration "${name}" already exists on the application`);
  }
  if (name in target) {
    throw new Error(`Decoration "${name}" collides with an existing Application member`);
  }
  Object.defineProperty(target, name, {
    value,
    enumerable: true,
    writable: false,
    configurable: true, // allow close() to clean up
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
      throw new Error(`[security-boundaries] ${verdict.message}`);
    }
    target.logger.warn(`[security-boundaries] ${verdict.message}`);
  }
}

/**
 * Finalize boot: mount app router last, run production security audits, mark ready.
 *
 * @internal
 */
export function finalizeApplicationBoot(target: ApplicationBootTarget): void {
  if (target.router && !target._routerMounted) {
    const rootMiddleware = target.router.routes();
    target._rootRoutesMiddleware = rootMiddleware;
    target.middlewareStack.push(rootMiddleware);
    target._routerMounted = true;
  }
  if (target.isProduction) {
    runSecurityAudits(target);
  }
  target._isReady = true;
}

/**
 * Execute extension setup sequence once with full decoration rollback on failure.
 *
 * @internal
 */
export async function runApplicationBoot<TApp extends ApplicationBootTarget>(
  target: TApp
): Promise<TApp> {
  const addedDecorations: string[] = [];
  const routerMountedBefore = target._routerMounted;
  const initialStackLength = target.middlewareStack.length;

  try {
    validateExtensionNeedsExist(target.extensions);

    const setupDone = new Set<string>();

    for (const extension of target.extensions) {
      if (extension.needs) {
        for (const dep of extension.needs) {
          if (!setupDone.has(dep)) {
            throw new Error(
              `Extension "${extension.name}" needs "${dep}", but "${dep}" was not ` +
                `registered before it. Register the "${dep}" extension before "${extension.name}".`
            );
          }
        }
      }

      const ctx: ExtensionContext = {
        app: target,
        logger: target.logger,
        container: target.container,
        env: target.options.env ?? 'development',
        name: extension.name,
        decorate: (name: string, value: unknown): void => {
          applyApplicationDecoration(target, name, value);
          addedDecorations.push(name);
        },
      };

      await extension.setup(ctx);
      setupDone.add(extension.name);
    }

    finalizeApplicationBoot(target);
    return target;
  } catch (err: unknown) {
    for (const name of addedDecorations) {
      Reflect.deleteProperty(target, name);
      target.decorations.delete(name);
    }
    if (!routerMountedBefore && target._routerMounted) {
      target.middlewareStack.length = initialStackLength;
      target._routerMounted = false;
      target._rootRoutesMiddleware = undefined;
    }
    throw err;
  }
}

/**
 * Lazily initialize and return the universal Web Fetch handler for `app.fetch`.
 *
 * @internal
 */
export function getOrCreateFetchRunner(target: ApplicationBootTarget): UniversalFetchHandler {
  if (!target._isReady && target.extensions.length === 0) {
    finalizeApplicationBoot(target);
    target._isRunning = true;
  }
  return (target._fetchRunner ??= createUniversalFetchHandler(
    target as never,
    target.options.fetch
  ));
}

/**
 * Execute graceful shutdown across extensions and onClose hooks in reverse registration order.
 *
 * @internal
 */
export async function runApplicationShutdown(
  target: ApplicationBootTarget,
  options?: CloseOptions
): Promise<Error[]> {
  target._isRunning = false;
  target._closeStarted = true;
  target.logger.info('Application is draining: graceful shutdown starting');

  if (!target._isReady && target.extensions.length > 0) {
    target.logger.warn(
      `close() called before ready() with ${String(target.extensions.length)} unbooted extension(s); calling destroy() anyway.`
    );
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
  target._isReady = false;
  target._readyPromise = null;
  target._closePromise = null;
  target._closeStarted = false;
  target._fetchRunner = undefined;

  if (target._routerMounted) {
    target.middlewareStack.pop();
    target._routerMounted = false;
    target._rootRoutesMiddleware = undefined;
  }

  return errors;
}
