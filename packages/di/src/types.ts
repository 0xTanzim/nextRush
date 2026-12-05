/**
 * Core types for @nextrush/di v4.2 (zero-dependency, Data-Oriented compiled DI container).
 * Runtime-independent: pure ES2025 TypeScript types with zero `any` on public APIs.
 * Shared base contracts (`Scope`, `ServiceOptions`, `ClassProvider`, `ValueProvider`) are
 * imported directly from `@nextrush/types` to keep a single source of truth.
 */

import type {
  Scope,
  ServiceOptions,
  ValueProvider,
} from '@nextrush/types';

export type { Scope, ServiceOptions, ValueProvider };

export type Constructor<T = unknown> = new (...args: never[]) => T;

export type AbstractConstructor<T = unknown> = abstract new (...args: never[]) => T;

export type Token<T = unknown> = Constructor<T> | AbstractConstructor<T> | string | symbol;

export type ServiceKind = 'service' | 'repository' | 'config' | 'injectable';

export interface ConfigOptions {
  readonly prefix?: string;
  readonly scope?: Scope;
}

export interface ClassProvider<T = unknown> {
  readonly useClass: Constructor<T>;
}

export const CONTAINER: Token<Container> = Symbol.for(
  '@nextrush/di/CONTAINER',
);

export interface FactoryProvider<T = unknown> {
  readonly useFactory: (...deps: unknown[]) => T | Promise<T>;
  /**
   * Positional dependencies passed directly to `useFactory(...deps)`.
   * Include `CONTAINER` explicitly when dynamic `container.resolve(...)` lookup is needed.
   */
  readonly inject?: readonly DependencySpec[];
}

export type Provider<T = unknown> =
  | ClassProvider<T>
  | ValueProvider<T>
  | FactoryProvider<T>;

export interface RegisterOptions {
  readonly scope?: Scope;
  /**
   * When true, appends to multi-registration list (`resolveAll`) without removing prior entries.
   * Defaults to true when registering multiple providers for the same token via `register()`.
   */
  readonly multi?: boolean;
}

/**
 * Marker object returned by `delay(() => TargetClass)` to break intentional
 * circular constructor dependencies cleanly without `reflect-metadata`.
 */
export interface DelayedToken<T = unknown> {
  readonly __nextrushDelay: true;
  readonly forwardRef: () => Constructor<T>;
}

export interface InjectionDescriptor<T = unknown> {
  readonly token: Token<T> | DelayedToken<T>;
  readonly optional?: boolean;
}

export type DependencySpec =
  | Token
  | DelayedToken
  | InjectionDescriptor;

/**
 * Optional static property classes can declare for zero-reflection DI
 * (works in bare tsx, esbuild, Bun, Deno, and Node native TS stripping).
 */
export interface StaticInjectableConstructor<T = object> extends Constructor<T> {
  readonly inject?: readonly DependencySpec[];
}

/**
 * Duck-typed service initialization hook (RFC-009).
 */
export interface OnInit {
  onInit(): void | Promise<void>;
}

/**
 * Duck-typed service teardown hook (RFC-009 + RFC-022).
 */
export interface OnShutdown {
  onShutdown(): void | Promise<void>;
}

/**
 * Duck-typed request-scoped resource disposal hook (v4.2).
 * Invoked automatically in reverse topological order when a request finishes
 * (sync return, async resolve, sync throw, or async rejection) — with 0 ns
 * hot-path overhead on routes whose request graph has no `OnRequestEnd` hooks.
 */
export interface OnRequestEnd {
  onRequestEnd(): void | Promise<void>;
}

export interface ShutdownOptions {
  /**
   * Optional bounded teardown budget in milliseconds (RFC-022).
   * When omitted, awaits each isolated hook without a timeout.
   */
  readonly timeout?: number;
}

/**
 * Module visibility descriptor passed into `container.compile({ modules })`
 * for zero-runtime-cost boot-time encapsulation enforcement.
 */
export interface ModuleVisibilityNode {
  readonly name: string;
  readonly global?: boolean;
  readonly imports?: readonly ModuleVisibilityNode[];
  readonly providers?: readonly Token[];
  readonly exports?: readonly Token[];
  readonly controllers?: readonly Token[];
}

export interface ProviderInspection {
  readonly token: string;
  readonly declaredScope: Scope;
  readonly effectiveScope: Scope;
  readonly bubbled: boolean;
  readonly bubbledFrom?: string;
  readonly dependencies: readonly string[];
  readonly hasInit: boolean;
  readonly hasShutdown: boolean;
  readonly hasRequestEnd: boolean;
}

export interface ContainerInspection {
  readonly requestSlotCount: number;
  readonly hasLifecycleHooks: boolean;
  readonly hasRequestDisposers: boolean;
  readonly providers: readonly ProviderInspection[];
}

export interface CompileOptions {
  /**
   * Optional module graph for boot-time `@Module({ exports })` encapsulation checks.
   */
  readonly modules?: readonly ModuleVisibilityNode[];
  /**
   * Controls how `singleton -> request` dependencies are handled:
   * - `'bubble'` (default): safely promotes the dependent's effectiveScope to `'request'`.
   * - `'error'`: throws `InvalidProviderError` at boot to enforce explicit scope alignment.
   */
  readonly strictScopes?: 'bubble' | 'error';
  /**
   * Tokens that should be compiled even if not yet explicitly registered
   * (e.g. controllers with metadata).
   */
  readonly entryTokens?: readonly Token[];
  /**
   * Optional error observer for `OnRequestEnd` / `[Symbol.dispose]` / `[Symbol.asyncDispose]`
   * failures. When omitted, disposal errors throw/reject directly.
   */
  readonly onDisposalError?: (error: Error) => void;
}

/**
 * Per-request instance cache backed by a dense integer-indexed slot array.
 * Implements TC39 Explicit Resource Management (`using` / `await using`) so
 * exiting a block deterministically runs `OnRequestEnd` / `[Symbol.dispose]`
 * hooks and releases slot references for immediate GC reclamation.
 */
export interface RequestScope {
  readonly slots: unknown[];
  get(slotId: number): unknown;
  set(slotId: number, value: unknown): void;
  has(slotId: number): boolean;
  [Symbol.dispose](): void;
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * Data-oriented per-route DI allocation strategy chosen once at boot time:
 * - `'none'`: all reachable tokens are singletons or pure transients (0 slots).
 * - `'tree'`: request-scoped graph is a tree with no shared nodes or disposers
 *             (0 slot array allocations — pure stack/register construction!).
 * - `'compact'`: contiguous per-route local slot array `0..K-1` for ONLY shared
 *                or disposable request tokens reachable by this route.
 * - `'full'`: full container slot table fallback when a dynamic factory injects
 *             `CONTAINER` and may call `container.resolve(...)` arbitrarily.
 */
export type RouteAllocationPlan = 'none' | 'tree' | 'compact' | 'full';

export interface RoutePlanOptions {
  /**
   * Optional request-context token (e.g. `ROUTE_CONTEXT`) passed directly in a
   * register argument instead of consuming an extra heap slot in tree/compact plans.
   */
  readonly contextToken?: Token;
}

export type RouteScopedResolver<T = unknown> = (slots?: unknown[], ctxValue?: unknown) => T;

export interface CompiledRoutePlan {
  readonly mode: RouteAllocationPlan;
  readonly slotCount: number;
  readonly hasDisposers: boolean;
  readonly usesContextToken: boolean;
  readonly contextSlotId: number | undefined;
  readonly createSlots: () => unknown[];
  getResolver<T>(token: Token<T>): RouteScopedResolver<T>;
  readonly disposeSlots: (slots: unknown[]) => void | Promise<void>;
}

/**
 * Immutable boot-compiled container for the request hot path.
 */
export interface CompiledContainer {
  readonly requestSlotCount: number;
  readonly hasLifecycleHooks: boolean;
  readonly hasRequestDisposers: boolean;
  has(token: Token): boolean;
  effectiveScopeOf(token: Token): Scope;
  usesRequestScopeOf(token: Token): boolean;
  getSlotId(token: Token): number | undefined;
  getSingleton<T>(token: Token<T>): T;
  createRequestScope(): RequestScope;
  /**
   * Ultra-low-allocation raw slot array creator for internal hot-path consumers
   * (inline packed literal for 0..4 slots, template slice for >4).
   */
  createRawSlots(): unknown[];
  resolveInRequest<T>(token: Token<T>, scope: RequestScope): T;
  /**
   * Disposes all instantiated request-scoped services implementing `OnRequestEnd`
   * in reverse topological order (sync-first: returns `void` with 0 Promise alloc
   * when all hooks are synchronous).
   */
  disposeRequestScope(scope: RequestScope): void | Promise<void>;
  /**
   * Returns a pre-bound factory thunk for public RequestScope consumers.
   */
  getResolver<T>(token: Token<T>): (scope?: RequestScope) => T;
  /**
   * Returns a pre-bound zero-wrapper factory thunk operating directly on raw slots[].
   */
  getRawResolver<T>(token: Token<T>): (slots?: unknown[]) => T;
  /**
   * Boot-compiles a Data-Oriented per-route DI plan over ONLY the subgraph
   * reachable from `rootTokens` (enabling zero-slot tree construction, compact
   * per-route slot arrays, and zero-overhead reverse-topo `OnRequestEnd` disposal).
   */
  compileRoutePlan(rootTokens: readonly Token[], options?: RoutePlanOptions): CompiledRoutePlan;
  inspect(): ContainerInspection;
  init(): Promise<void>;
  /**
   * Runs `onShutdown()` in reverse topological order with per-hook isolation and
   * optional bounded timeout (RFC-022). Returns any collected errors.
   */
  shutdown(options?: ShutdownOptions): Promise<Error[]>;
  /**
   * ES2025/2026 Explicit Resource Management (`await using compiled = container.compile()`).
   */
  [Symbol.asyncDispose](): Promise<void>;
}

export interface Container {
  register<T>(token: Token<T>, provider: Provider<T>, options?: RegisterOptions): this;
  resolve<T>(token: Token<T>): T;
  resolveAsync<T>(token: Token<T>): Promise<T>;
  resolveAll<T>(token: Token<T>): T[];
  isRegistered(token: Token): boolean;
  clearInstances(): void;
  reset(): void;
  createChild(): Container;
  bootstrap(): Promise<void>;
  compile(options?: CompileOptions): CompiledContainer;
}
