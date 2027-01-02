import { DI_TOKEN } from '@nextrush/stage-meta';
import { DIError } from './errors.js';
import { validateProvider, type ProviderRecord } from './graph-analyzer.js';
import type {
  Constructor,
  DefaultTokenProvider,
  DependencySpec,
  InferTokens,
  Provider,
  Scope,
  SymbolToken,
  Token,
  TokenInput,
} from './types.js';

const DEFAULT_TOKEN_PROVIDERS = new WeakMap<symbol, ProviderRecord>();

export function createToken<
  T,
  const TDeps extends readonly DependencySpec[] = readonly [],
>(
  description: string,
  defaultProvider?:
    | {
        readonly useValue: T;
        readonly scope?: Scope;
      }
    | {
        readonly useClass: Constructor<T>;
        readonly scope?: Scope;
        readonly lazy?: boolean;
      }
    | {
        readonly useFactory: (...deps: InferTokens<TDeps>) => T | Promise<T>;
        readonly inject?: TDeps;
        readonly scope?: Scope;
        readonly lazy?: boolean;
      },
): SymbolToken<T>;
export function createToken<T>(
  description: string,
  defaultProvider?: DefaultTokenProvider<T>,
): SymbolToken<T>;
export function createToken<T>(
  description: string,
  defaultProvider?: DefaultTokenProvider<T>,
): SymbolToken<T> {
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw new DIError(
      'createToken(description) requires a non-empty string description, e.g. createToken<Database>("DATABASE").',
      'DI_INVALID_TOKEN',
    );
  }
  const sym = Symbol(description) as SymbolToken<T>;
  if (defaultProvider !== undefined) {
    validateProvider(sym, defaultProvider);
    const scope: Scope = defaultProvider.scope ?? 'singleton';
    const lazy = 'lazy' in defaultProvider ? defaultProvider.lazy === true : false;
    const provider: Provider<T> = 'useValue' in defaultProvider
      ? { useValue: defaultProvider.useValue }
      : 'useClass' in defaultProvider
        ? { useClass: defaultProvider.useClass }
        : {
            useFactory: defaultProvider.useFactory,
            ...(defaultProvider.inject !== undefined ? { inject: defaultProvider.inject } : {}),
          };
    DEFAULT_TOKEN_PROVIDERS.set(sym, {
      token: sym,
      provider,
      declaredScope: scope,
      ...(lazy ? { lazy: true } : {}),
    });
  }
  return sym;
}

export function getDefaultTokenProvider(token: Token): ProviderRecord | undefined {
  return typeof token === 'symbol' ? DEFAULT_TOKEN_PROVIDERS.get(token) : undefined;
}

export function isToken(value: unknown): value is Token {
  return typeof value === 'function' || typeof value === 'string' || typeof value === 'symbol';
}

export function assertValidToken(value: unknown): asserts value is Token {
  if (!isToken(value)) {
    throw new DIError(
      `Invalid DI token: expected a class constructor, string, or symbol (received ${value === null ? 'null' : typeof value}).`,
      'DI_INVALID_TOKEN',
    );
  }
}

export function unwrapToken<T = unknown>(value: TokenInput<T>): Token<T> {
  const raw: unknown = value;
  if (typeof raw === 'object' && raw !== null && DI_TOKEN in raw) {
    const inner: unknown = (raw as Record<symbol, unknown>)[DI_TOKEN];
    if (isToken(inner)) return inner as Token<T>;
    throw new DIError(
      'Invalid [DI_TOKEN] carrier: expected a symbol, string, or constructor token.',
      'DI_INVALID_TOKEN',
    );
  }
  return raw as Token<T>;
}
