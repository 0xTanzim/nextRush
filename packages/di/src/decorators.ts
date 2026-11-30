import {
  markInjectable,
  markParameterOptional,
  setInjectToken,
  setServiceMetadata,
} from './metadata.js';
import type {
  ConfigOptions,
  Constructor,
  DelayedToken,
  ServiceOptions,
  Token,
} from './types.js';

/**
 * Pure metadata-only decorators.
 *
 * IMPORTANT (RFC-051): Decorators NEVER mutate a process-global container at
 * import time. They record metadata into module-local WeakMaps so multiple apps
 * and parallel test suites remain completely isolated.
 */

export function Service(options?: ServiceOptions): ClassDecorator {
  const scope = options?.scope ?? 'singleton';
  return (target) => {
    setServiceMetadata(target, 'service', scope);
  };
}

export function Repository(options?: ServiceOptions): ClassDecorator {
  const scope = options?.scope ?? 'singleton';
  return (target) => {
    setServiceMetadata(target, 'repository', scope);
  };
}

export function Config(options?: ConfigOptions): ClassDecorator {
  const scope = options?.scope ?? 'singleton';
  return (target) => {
    setServiceMetadata(target, 'config', scope, options?.prefix);
  };
}

export function Injectable(options?: ServiceOptions): ClassDecorator {
  const scope = options?.scope ?? 'singleton';
  return (target) => {
    markInjectable(target);
    setServiceMetadata(target, 'injectable', scope);
  };
}

/**
 * Explicit parameter injection decorator. Works with zero `reflect-metadata`.
 */
export function inject(token: Token | DelayedToken): ParameterDecorator {
  return (target, _propertyKey, parameterIndex) => {
    setInjectToken(target, parameterIndex, token);
  };
}

/**
 * Marks a constructor parameter as optional so missing tokens resolve to `undefined`.
 */
export function Optional(): ParameterDecorator {
  return (target, _propertyKey, parameterIndex) => {
    markParameterOptional(target, parameterIndex);
  };
}

/**
 * Wraps a forward class reference to break intentional circular dependencies.
 * Works identically in `@inject(delay(() => B))` and `static inject = [delay(() => B)]`.
 */
export function delay<T>(forwardRef: () => Constructor<T>): DelayedToken<T> {
  return Object.freeze({
    __nextrushDelay: true as const,
    forwardRef,
  });
}
