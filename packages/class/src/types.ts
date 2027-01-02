import type {
  CompiledContainer,
  Constructor,
  Container,
  DependencySpec,
  ProviderInspection,
  RouteAllocationPlan,
  Scope,
  ShutdownOptions,
  SymbolToken,
  Token,
  TokenInput,
} from '@nextrush/di';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  HttpMethod as CoreHttpMethod,
  RouteAuthPolicy,
  RouteMetadata as CoreRouteMetadata,
  StandardSchemaIssue,
  TeardownContext,
  TelemetryObserver,
  StandardSchemaResult,
  StandardSchemaV1,
} from '@nextrush/types';

export type HttpMethod = CoreHttpMethod | 'ALL';

export { BODY_READER, ROUTE_METADATA };
export type {
  RouteAuthPolicy,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
};

export const ROUTE_CONTEXT: SymbolToken<RouteContext> = Symbol.for(
  'nextrush:class:routeContext',
);

export interface ValidationTargetSpec {
  readonly body?: StandardSchemaV1;
  readonly query?: StandardSchemaV1;
  readonly params?: StandardSchemaV1;
  readonly headers?: StandardSchemaV1;
}

export type ValidationInput = StandardSchemaV1 | ValidationTargetSpec;

export interface ValidateOptions {
  readonly errorStatus?: number;
}

export interface RouteValidationConfig {
  readonly spec: ValidationTargetSpec;
  readonly options?: ValidateOptions;
}

export interface RouteDocMetadata {
  readonly request?: {
    readonly body?: StandardSchemaV1;
    readonly query?: StandardSchemaV1;
    readonly params?: StandardSchemaV1;
    readonly headers?: StandardSchemaV1;
  };
  readonly responses?: Readonly<Record<number, StandardSchemaV1>>;
  readonly responseDescriptions?: Readonly<Record<number, string>>;
  readonly responseHeaders?: CoreRouteMetadata['responseHeaders'];
  readonly statusCode?: number;
  readonly summary?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly operationId?: string;
  readonly security?: CoreRouteMetadata['security'];
  readonly requestMediaType?: string;
  readonly responseMediaType?: string;
  readonly deprecated?: boolean;
  readonly visibility?: 'public' | 'internal';
  readonly acceptQuery?: readonly string[];
  readonly authPolicy?: RouteAuthPolicy;
}

export interface RouteContext {
  readonly method: string;
  readonly path: string;
  readonly url?: string;
  readonly signal?: AbortSignal | undefined;
  readonly raw?: unknown;
  readonly ip?: string | undefined;
  readonly originalPath?: string | undefined;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body?: unknown;
  readonly state: Record<string, unknown>;
  readonly responded?: boolean;
  status: number;
  [BODY_READER]?: (() => Promise<unknown>) | undefined;

  get?(name: string): string | undefined;

  readBody?(): Promise<unknown>;

  set(name: string, value: string): unknown;
  json(data: unknown, status?: number): unknown;
  send(data?: unknown, status?: number): unknown;
  redirect?(url: string, status?: number): unknown;
}

export type RouteHandler = ((ctx: RouteContext) => unknown) & {
  [ROUTE_METADATA]?: CoreRouteMetadata;
};

export type MiddlewareFn = (ctx: RouteContext, next: () => unknown) => unknown;

export interface ExtensionLike {
  readonly name: string;
  readonly needs?: readonly string[];
  setup(): void | Promise<void>;
  destroy?(ctx?: TeardownContext): void | Promise<void>;
}

export interface AppLike {
  readonly container?: Container;
  readonly telemetryObserver?: TelemetryObserver | undefined;
  /** Per-app capability registry used by `registerModule` to resolve observe handles (`OBSERVE_HANDLE_KEY`). */
  readonly capabilities?: {
    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
    get<T>(key: symbol | string): T | undefined;
  };
  readonly router?: {
    options?: ((path: string, handler: never) => unknown) | object;
  };
  route?(...args: never[]): unknown;
  get?(path: string, handler: never): unknown;
  post?(path: string, handler: never): unknown;
  put?(path: string, handler: never): unknown;
  patch?(path: string, handler: never): unknown;
  delete?(path: string, handler: never): unknown;
  query?(path: string, handler: never): unknown;
  head?(path: string, handler: never): unknown;
  options?: ((path: string, handler: never) => unknown) | object;
  all?(path: string, handler: never): unknown;
  extend?(extension: ExtensionLike): unknown;
  onClose?(hook: () => void | Promise<void>): unknown;
}

export interface GuardContext {
  readonly method: string;
  readonly path: string;
  readonly url: string | undefined;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: unknown;
  readonly state: Record<string, unknown>;
  readonly signal?: AbortSignal | undefined;
  readonly raw?: unknown;
  readonly ip?: string | undefined;
  readonly originalPath?: string | undefined;
  readonly metadata: ReadonlyMap<string | symbol, unknown>;
  get(name: string): string | undefined;
  getMetadata(key: string | symbol): unknown;
  hasMetadata(key: string | symbol): boolean;
}

export interface CanActivate {
  canActivate(ctx: GuardContext): boolean | Promise<boolean>;
}

export type GuardFn = (ctx: GuardContext) => boolean | Promise<boolean>;

export type GuardInput = Constructor<CanActivate> | CanActivate | GuardFn;

export interface Interceptor {
  intercept(ctx: RouteContext, next: () => unknown): unknown;
}

export type InterceptorFn = (ctx: RouteContext, next: () => unknown) => unknown;

export type InterceptorInput = Constructor<Interceptor> | Interceptor | InterceptorFn;

export type ErrorConstructor<E extends Error = Error> = abstract new (...args: never[]) => E;

export interface ExceptionFilter<TError = unknown> {
  readonly catches?: readonly ErrorConstructor[];
  catch(error: TError, ctx: RouteContext): unknown;
}

export type FilterInput = Constructor<ExceptionFilter> | ExceptionFilter;

export interface Stage3DecoratorContextMeta {
  readonly kind: string;
  readonly name: string | symbol | undefined;
  readonly metadata?: Record<PropertyKey, unknown> | undefined;
}

type AnyClassCtor = abstract new (...args: never[]) => unknown;

export interface DualClassDecorator {
  <TFunction extends AnyClassCtor>(target: TFunction): TFunction | undefined;
  <T extends AnyClassCtor>(
    target: T,
    context: {
      readonly kind: 'class';
      readonly name: string | undefined;
      readonly metadata?: Record<PropertyKey, unknown> | undefined;
    },
  ): T | undefined;
}

export interface DualMethodDecorator {
  <T>(
    target: object,
    propertyKey: string | symbol,
    descriptor: TypedPropertyDescriptor<T>,
  ): TypedPropertyDescriptor<T> | undefined;
  <This, Args extends unknown[], Return>(
    target: (this: This, ...args: Args) => Return,
    context: {
      readonly kind: 'method';
      readonly name: string | symbol;
      readonly metadata?: Record<PropertyKey, unknown> | undefined;
    },
  ): ((this: This, ...args: Args) => Return) | undefined;
}

export interface DualClassAndMethodDecorator extends DualClassDecorator, DualMethodDecorator {}

export type ParamSource = 'param' | 'query' | 'body' | 'header' | 'ctx' | 'validated' | 'custom';

export interface ParamDescriptor {
  readonly index: number;
  readonly source: ParamSource;
  readonly key?: string;
  readonly customFn?: (data: unknown, ctx: RouteContext) => unknown;
  readonly customData?: unknown;
}

export interface RedirectMetadata {
  readonly url: string;
  readonly status: number;
}

export interface RouteMetadata {
  readonly method: HttpMethod;
  readonly path: string;
  readonly handlerName: string | symbol;
  readonly params: readonly ParamDescriptor[];
  readonly statusCode?: number;
  readonly headers?: readonly (readonly [string, string])[];
  readonly redirect?: RedirectMetadata;
  readonly guards: readonly GuardInput[];
  readonly interceptors: readonly InterceptorInput[];
  readonly middlewares: readonly MiddlewareFn[];
  readonly filters: readonly FilterInput[];
  readonly validations: readonly RouteValidationConfig[];
  readonly authPolicy?: RouteAuthPolicy;
  readonly doc?: RouteDocMetadata;
  readonly metadata?: ReadonlyMap<string | symbol, unknown>;
}

export interface ControllerMetadata {
  readonly target: Constructor;
  readonly prefix: string;
  readonly routes: readonly RouteMetadata[];
  readonly guards: readonly GuardInput[];
  readonly interceptors: readonly InterceptorInput[];
  readonly middlewares: readonly MiddlewareFn[];
  readonly filters: readonly FilterInput[];
  readonly tags?: readonly string[];
  readonly authPolicy?: RouteAuthPolicy;
  readonly metadata?: ReadonlyMap<string | symbol, unknown>;
}

export type ProviderRegistration<T = unknown> =
  | {
      readonly provide: Token<T>;
      readonly useValue: T;
      readonly scope?: Scope;
      readonly multi?: boolean;
      readonly lazy?: boolean;
    }
  | {
      readonly provide: Token<T>;
      readonly useClass: Constructor<T>;
      readonly scope?: Scope;
      readonly multi?: boolean;
      readonly lazy?: boolean;
    }
  | {
      readonly provide: Token<T>;
      readonly useFactory: (...deps: never[]) => T | Promise<T>;
      readonly inject?: readonly DependencySpec[];
      readonly scope?: Scope;
      readonly multi?: boolean;
      readonly lazy?: boolean;
    };

export type ModuleProviderInput = Constructor | ProviderRegistration;

export interface ModuleMetadata {
  readonly imports?: readonly AsyncModuleInput[];
  readonly providers?: readonly ModuleProviderInput[];
  readonly exports?: readonly TokenInput[];
  readonly controllers?: readonly Constructor[];
  readonly global?: boolean;
  readonly prefix?: string;
}

export interface DynamicModule extends ModuleMetadata {
  readonly module: Constructor;
}

export type ModuleInput = Constructor | DynamicModule;
export type AsyncModuleInput = ModuleInput | Promise<ModuleInput>;

export type MethodKeys<TInstance extends object> = {
  [K in keyof TInstance]: TInstance[K] extends (...args: never[]) => unknown ? K : never;
}[keyof TInstance] &
  (string | symbol);

export type ControllerHandlerKey<TInstance extends object> = [MethodKeys<TInstance>] extends [never]
  ? keyof TInstance & (string | symbol)
  : MethodKeys<TInstance>;

export interface RouteDefinitionInput<TInstance extends object> {
  readonly method: HttpMethod;
  readonly path?: string;
  readonly handler: ControllerHandlerKey<TInstance>;
  readonly params?: readonly Omit<ParamDescriptor, 'index'>[];
  readonly statusCode?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly redirect?: RedirectMetadata;
  readonly guards?: readonly GuardInput[];
  readonly interceptors?: readonly InterceptorInput[];
  readonly middlewares?: readonly MiddlewareFn[];
  readonly filters?: readonly FilterInput[];
  readonly validate?: ValidationInput;
  readonly validateOptions?: ValidateOptions;
  readonly authPolicy?: RouteAuthPolicy;
  readonly endpoint?: RouteDocMetadata;
  readonly returns?: Readonly<Record<number, StandardSchemaV1>>;
  readonly metadata?: Readonly<Record<string | symbol, unknown>> | ReadonlyMap<string | symbol, unknown>;
}

export interface ControllerDefinitionInput<TInstance extends object> {
  readonly target: Constructor<TInstance>;
  readonly prefix?: string;
  readonly guards?: readonly GuardInput[];
  readonly interceptors?: readonly InterceptorInput[];
  readonly middlewares?: readonly MiddlewareFn[];
  readonly filters?: readonly FilterInput[];
  readonly tags?: readonly string[];
  readonly authPolicy?: RouteAuthPolicy;
  readonly metadata?: Readonly<Record<string | symbol, unknown>> | ReadonlyMap<string | symbol, unknown>;
  readonly routes: readonly RouteDefinitionInput<TInstance>[];
}

export interface CompiledRoute {
  readonly key: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly controllerName: string;
  readonly handlerName: string;
  readonly moduleName?: string;
  readonly effectiveScope: Scope;
  readonly allocationPlan: RouteAllocationPlan;
  readonly localSlotCount: number;
  readonly hasRequestDisposers: boolean;
  readonly paramCount: number;
  readonly guardCount: number;
  readonly interceptorCount: number;
  readonly filterCount: number;
  readonly hasValidation: boolean;
  readonly metadata?: RouteDocMetadata;
  readonly metadataKeys?: readonly string[];
  readonly preStages?: readonly MiddlewareFn[];
  readonly handler: RouteHandler;
}

export interface ApplicationGraph {
  readonly routes: readonly CompiledRoute[];
  readonly modules: readonly string[];
  readonly requestSlotCount: number;
  readonly hasLifecycleHooks: boolean;
}

export interface RegisterOptions {
  readonly container?: Container;
  readonly providers?: readonly ModuleProviderInput[];
  readonly guards?: readonly GuardInput[];
  readonly interceptors?: readonly InterceptorInput[];
  readonly middlewares?: readonly MiddlewareFn[];
  readonly filters?: readonly FilterInput[];
  readonly strictScopes?: 'bubble' | 'error';
  readonly lazySingletons?: boolean;
  readonly prefix?: string;
  readonly validation?: ValidateOptions;
}

export interface ModuleInspection {
  readonly name: string;
  readonly global: boolean;
  readonly imports: readonly string[];
  readonly providers: readonly string[];
  readonly exports: readonly string[];
  readonly controllers: readonly string[];
}

export interface RouteInspection {
  readonly method: HttpMethod;
  readonly path: string;
  readonly controller: string;
  readonly handler: string;
  readonly module?: string;
  readonly effectiveScope: Scope;
  readonly allocationPlan: RouteAllocationPlan;
  readonly localSlotCount: number;
  readonly hasRequestDisposers: boolean;
  readonly guardCount: number;
  readonly interceptorCount: number;
  readonly filterCount: number;
  readonly hasValidation: boolean;
  readonly metadataKeys: readonly string[];
}

export interface InspectionCheck {
  readonly id:
    | 'NR_CHECK_SCOPE_BUBBLED'
    | 'NR_CHECK_UNUSED_PROVIDER'
    | 'NR_CHECK_FULL_PLAN_FALLBACK'
    | 'NR_CHECK_UNWIRED_LIFECYCLE';
  readonly code:
    | 'NR_CHECK_SCOPE_BUBBLED'
    | 'NR_CHECK_UNUSED_PROVIDER'
    | 'NR_CHECK_FULL_PLAN_FALLBACK'
    | 'NR_CHECK_UNWIRED_LIFECYCLE';
  readonly severity: 'warning' | 'info';
  readonly target: string;
  readonly message: string;
  readonly fix: string;
  readonly retryable: boolean;
  readonly state: 'declared';
}

export interface ApplicationInspection {
  readonly requestSlotCount: number;
  readonly hasLifecycleHooks: boolean;
  readonly hasRequestDisposers: boolean;
  readonly modules: readonly ModuleInspection[];
  readonly providers: readonly ProviderInspection[];
  readonly routes: readonly RouteInspection[];
  readonly checks: readonly InspectionCheck[];
}

export interface RegisteredApplication<TApp extends AppLike = AppLike> {
  readonly application: TApp;
  readonly graph: ApplicationGraph;
  readonly container: Container;
  readonly compiled: CompiledContainer;
  inspect(): ApplicationInspection;
  init(): Promise<void>;
  shutdown(options?: ShutdownOptions): Promise<Error[]>;
  [Symbol.asyncDispose](): Promise<void>;
}
