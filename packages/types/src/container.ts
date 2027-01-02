export type Scope = 'singleton' | 'transient' | 'request';

export interface ServiceOptions {
  scope?: Scope;
  lazy?: boolean;
}

export interface ValueProvider<T> {
  useValue: T;
}

export type Constructor<T = unknown> = new (...args: never[]) => T;

export type AbstractConstructor<T = unknown> = abstract new (...args: never[]) => T;

export declare const TOKEN_TYPE_BRAND: unique symbol;

export type SymbolToken<T = unknown> = symbol & { readonly [TOKEN_TYPE_BRAND]?: T };

export type Token<T = unknown> =
  | Constructor<T>
  | AbstractConstructor<T>
  | string
  | symbol
  | SymbolToken<T>;

export type DefaultTokenProvider<T = unknown> =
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
      readonly useFactory: (...deps: never[]) => T | Promise<T>;
      readonly inject?: readonly DependencySpec[];
      readonly scope?: Scope;
      readonly lazy?: boolean;
    };

export declare const DI_TOKEN: unique symbol;

export interface TokenCarrier<T = unknown> {
  readonly [DI_TOKEN]: Token<T>;
}

export type TokenInput<T = unknown> = Token<T> | TokenCarrier<T>;

export type InferToken<T> = T extends SymbolToken<infer V>
  ? V
  : T extends TokenCarrier<infer V>
    ? V
    : T extends InjectionDescriptor<infer V>
      ? T extends { readonly optional?: infer Opt }
        ? boolean extends Opt
          ? V | undefined
          : Opt extends true
            ? V | undefined
            : V
        : V
      : T extends DelayedToken<infer V>
        ? V
        : T extends AbstractConstructor<infer V>
          ? V
          : T extends Constructor<infer V>
            ? V
            : unknown;

export type InferTokens<T extends readonly unknown[]> = {
  readonly [K in keyof T]: InferToken<T[K]>;
};

export type ServiceKind = 'service' | 'repository' | 'config' | 'injectable';

export interface ConfigOptions {
  readonly prefix?: string;
  readonly scope?: Scope;
  readonly lazy?: boolean;
}

export interface ClassProvider<T = unknown> {
  readonly useClass: Constructor<T>;
}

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
  | TokenCarrier
  | DelayedToken
  | InjectionDescriptor;

export interface FactoryProvider<T = unknown> {
  readonly useFactory: (...deps: never[]) => T | Promise<T>;
  readonly inject?: readonly DependencySpec[];
}

export type Provider<T = unknown> =
  | ClassProvider<T>
  | ValueProvider<T>
  | FactoryProvider<T>;

export interface RegisterOptions {
  readonly scope?: Scope;
  readonly multi?: boolean;
  readonly lazy?: boolean;
}

export interface StaticInjectableConstructor<T = object> extends Constructor<T> {
  readonly inject?: readonly DependencySpec[];
}

export interface OnInit {
  onInit(): void | Promise<void>;
}

export interface OnShutdown {
  onShutdown(): void | Promise<void>;
}

export interface OnRequestEnd {
  onRequestEnd(): void | Promise<void>;
}

export interface ShutdownOptions {
  readonly timeout?: number;
}

export interface ModuleVisibilityNode {
  readonly name: string;
  readonly global?: boolean;
  readonly imports?: readonly ModuleVisibilityNode[];
  readonly providers?: readonly Token[];
  readonly exports?: readonly Token[];
  readonly exportedModules?: readonly ModuleVisibilityNode[];
  readonly controllers?: readonly Token[];
  readonly pipelineConsumers?: readonly Token[];
}

export interface ProviderInspection {
  readonly token: string;
  readonly declaredScope: Scope;
  readonly effectiveScope: Scope;
  readonly lazy?: boolean;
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

export interface InstanceDecoratorMeta {
  readonly token: Token;
  readonly scope: Scope;
  readonly providerKind: 'class' | 'factory' | 'value';
  readonly target?: Constructor;
}

export interface InstanceVisitor {
  readonly match?: (meta: InstanceDecoratorMeta) => boolean;
  visit<T>(instance: T, meta: InstanceDecoratorMeta): T;
}

export interface CompileOptions {
  readonly modules?: readonly ModuleVisibilityNode[];
  readonly overrideTokens?: readonly Token[];
  readonly appPipelineConsumers?: readonly Token[];
  readonly strictScopes?: 'bubble' | 'error';
  readonly lazySingletons?: boolean;
  readonly entryTokens?: readonly Token[];
  readonly onDisposalError?: (error: Error) => void;
  readonly instanceVisitor?: InstanceVisitor;
}

export interface RequestScope {
  readonly slots: unknown[];
  get(slotId: number): unknown;
  set(slotId: number, value: unknown): void;
  has(slotId: number): boolean;
  [Symbol.dispose](): void;
  [Symbol.asyncDispose](): Promise<void>;
}

export type RouteAllocationPlan = 'none' | 'tree' | 'compact' | 'full';

export interface RoutePlanOptions {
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

export interface CompiledContainer {
  readonly requestSlotCount: number;
  readonly hasLifecycleHooks: boolean;
  readonly hasRequestDisposers: boolean;
  has(token: TokenInput): boolean;
  effectiveScopeOf(token: TokenInput): Scope;
  isLazyOf(token: TokenInput): boolean;
  usesRequestScopeOf(token: TokenInput): boolean;
  getSlotId(token: TokenInput): number | undefined;
  getSingleton<T>(token: TokenInput<T>): T;
  createRequestScope(): RequestScope;
  createRawSlots(): unknown[];
  resolveInRequest<T>(token: TokenInput<T>, scope: RequestScope): T;
  disposeRequestScope(scope: RequestScope): void | Promise<void>;
  getResolver<T>(token: TokenInput<T>): (scope?: RequestScope) => T;
  getRawResolver<T>(token: TokenInput<T>): (slots?: unknown[]) => T;
  compileRoutePlan(rootTokens: readonly Token[], options?: RoutePlanOptions): CompiledRoutePlan;
  inspect(): ContainerInspection;
  init(): Promise<void>;
  shutdown(options?: ShutdownOptions): Promise<Error[]>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface Container {
  register<T>(token: TokenInput<T>, provider: Provider<T>, options?: RegisterOptions): this;
  resolve<T>(token: TokenInput<T>): T;
  resolveAsync<T>(token: TokenInput<T>): Promise<T>;
  resolveAll<T>(token: TokenInput<T>): T[];
  isRegistered(token: TokenInput): boolean;
  clearInstances(): void;
  reset(): void;
  createChild(): Container;
  bootstrap(): Promise<void>;
  compile(options?: CompileOptions): CompiledContainer;
}
