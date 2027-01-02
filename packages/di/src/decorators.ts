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

type AnyClassFn = abstract new (...args: never[]) => unknown;

export interface DualClassDecorator {
  <TFunction extends AnyClassFn>(target: TFunction): TFunction | undefined;
  <T extends AnyClassFn>(
    target: T,
    context: {
      readonly kind: 'class';
      readonly name: string | undefined;
      readonly metadata?: Record<PropertyKey, unknown> | undefined;
    },
  ): T | undefined;
}

export function Service(options?: ServiceOptions): DualClassDecorator {
  const scope = options?.scope ?? 'singleton';
  const lazy = options?.lazy;
  return (target: AnyClassFn): undefined => {
    setServiceMetadata(target, 'service', scope, undefined, lazy);
  };
}

export function Repository(options?: ServiceOptions): DualClassDecorator {
  const scope = options?.scope ?? 'singleton';
  const lazy = options?.lazy;
  return (target: AnyClassFn): undefined => {
    setServiceMetadata(target, 'repository', scope, undefined, lazy);
  };
}

export function Config(options?: ConfigOptions): DualClassDecorator {
  const scope = options?.scope ?? 'singleton';
  const lazy = options?.lazy;
  return (target: AnyClassFn): undefined => {
    setServiceMetadata(target, 'config', scope, options?.prefix, lazy);
  };
}

export function Injectable(options?: ServiceOptions): DualClassDecorator {
  const scope = options?.scope ?? 'singleton';
  const lazy = options?.lazy;
  return (target: AnyClassFn): undefined => {
    markInjectable(target);
    setServiceMetadata(target, 'injectable', scope, undefined, lazy);
  };
}

export function inject(token: Token | DelayedToken): ParameterDecorator {
  return (target, _propertyKey, parameterIndex) => {
    setInjectToken(target, parameterIndex, token);
  };
}

export function Optional(): ParameterDecorator {
  return (target, _propertyKey, parameterIndex) => {
    markParameterOptional(target, parameterIndex);
  };
}

export function delay<T>(forwardRef: () => Constructor<T>): DelayedToken<T> {
  return Object.freeze({
    __nextrushDelay: true as const,
    forwardRef,
  });
}
