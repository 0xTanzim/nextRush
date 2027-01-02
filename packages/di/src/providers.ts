import { formatToken, InvalidProviderError } from './errors.js';
import { validateProvider } from './graph-analyzer.js';
import { assertValidToken, unwrapToken } from './token.js';
import type {
  Constructor,
  DependencySpec,
  InferTokens,
  Provider,
  RegisterOptions,
  Scope,
  Token,
  TokenInput,
} from './types.js';

export interface TypedValueProviderRegistration<T = unknown> {
  readonly provide: Token<T>;
  readonly useValue: T;
  readonly scope?: Scope;
  readonly multi?: boolean;
}

export interface TypedClassProviderRegistration<T = unknown> {
  readonly provide: Token<T>;
  readonly useClass: Constructor<T>;
  readonly scope?: Scope;
  readonly multi?: boolean;
  readonly lazy?: boolean;
}

export interface TypedFactoryProviderRegistration<
  T = unknown,
  TDeps extends readonly DependencySpec[] = readonly DependencySpec[],
> {
  readonly provide: Token<T>;
  readonly useFactory: (...deps: InferTokens<TDeps>) => T | Promise<T>;
  readonly inject?: TDeps;
  readonly scope?: Scope;
  readonly multi?: boolean;
  readonly lazy?: boolean;
}

export type TypedProviderRegistration<T = unknown> =
  | TypedValueProviderRegistration<T>
  | TypedClassProviderRegistration<T>
  | TypedFactoryProviderRegistration<T, readonly never[]>;

export interface NormalizedProviderRegistration {
  readonly provide: Token;
  readonly provider: Provider;
  readonly options?: RegisterOptions;
}

export function provideValue<T>(
  token: TokenInput<T>,
  useValue: T,
  options?: { readonly scope?: Scope; readonly multi?: boolean },
): TypedValueProviderRegistration<T> {
  const provide = unwrapToken(token);
  return {
    provide,
    useValue,
    ...(options?.scope !== undefined ? { scope: options.scope } : {}),
    ...(options?.multi !== undefined ? { multi: options.multi } : {}),
  };
}

export function provideClass<T>(
  token: TokenInput<T>,
  useClass: Constructor<T>,
  options?: RegisterOptions,
): TypedClassProviderRegistration<T> {
  const provide = unwrapToken(token);
  return {
    provide,
    useClass,
    ...(options?.scope !== undefined ? { scope: options.scope } : {}),
    ...(options?.multi !== undefined ? { multi: options.multi } : {}),
    ...(options?.lazy !== undefined ? { lazy: options.lazy } : {}),
  };
}

export function provideFactory<T, const TDeps extends readonly DependencySpec[] = readonly []>(
  token: TokenInput<T>,
  inject: TDeps,
  useFactory: (...deps: InferTokens<TDeps>) => T | Promise<T>,
  options?: RegisterOptions,
): TypedFactoryProviderRegistration<T, TDeps> {
  const provide = unwrapToken(token);
  return {
    provide,
    inject,
    useFactory,
    ...(options?.scope !== undefined ? { scope: options.scope } : {}),
    ...(options?.multi !== undefined ? { multi: options.multi } : {}),
    ...(options?.lazy !== undefined ? { lazy: options.lazy } : {}),
  };
}

export function normalizeProviderInput(input: unknown): NormalizedProviderRegistration {
  if (typeof input === 'function') {
    const ctor = input as Constructor;
    return { provide: ctor, provider: { useClass: ctor } };
  }
  if (typeof input !== 'object' || input === null) {
    throw new InvalidProviderError(
      String(input),
      'provider registration must be a class constructor or { provide, useValue | useClass | useFactory } object',
    );
  }
  const raw = input as Record<string, unknown>;
  const provide = unwrapToken(raw.provide as TokenInput);
  assertValidToken(provide);

  if ('provider' in raw) {
    throw new InvalidProviderError(
      provide,
      `nested "{ provide, provider: { ... } }" syntax is not supported for ${formatToken(provide)}; use flat { provide, useValue | useClass | useFactory, inject?, scope?, multi?, lazy? }`,
    );
  }

  const hasValue = 'useValue' in raw;
  const hasClass = 'useClass' in raw && raw.useClass !== undefined;
  const hasFactory = 'useFactory' in raw && raw.useFactory !== undefined;
  const count = Number(hasValue) + Number(hasClass) + Number(hasFactory);
  if (count !== 1) {
    throw new InvalidProviderError(
      provide,
      `expected exactly one of useValue, useClass, or useFactory (received ${String(count)})`,
    );
  }

  const options: RegisterOptions | undefined =
    raw.scope !== undefined || raw.multi !== undefined || raw.lazy !== undefined
      ? {
          ...(raw.scope !== undefined ? { scope: raw.scope as Scope } : {}),
          ...(raw.multi !== undefined ? { multi: raw.multi as boolean } : {}),
          ...(raw.lazy !== undefined ? { lazy: raw.lazy as boolean } : {}),
        }
      : undefined;

  let provider: Provider;
  if (hasValue) {
    provider = { useValue: raw.useValue };
  } else if (hasClass) {
    provider = { useClass: raw.useClass as Constructor };
  } else {
    provider = {
      useFactory: raw.useFactory as (...deps: unknown[]) => unknown,
      ...(raw.inject !== undefined ? { inject: raw.inject as readonly DependencySpec[] } : {}),
    };
  }

  validateProvider(provide, provider);
  return options !== undefined ? { provide, provider, options } : { provide, provider };
}
