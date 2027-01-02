export { createContainer, registerClass } from './container.js';
export { assertValidToken, createToken, isToken, unwrapToken } from './token.js';
export {
  normalizeProviderInput,
  provideClass,
  provideFactory,
  provideValue,
  type NormalizedProviderRegistration,
  type TypedClassProviderRegistration,
  type TypedFactoryProviderRegistration,
  type TypedProviderRegistration,
  type TypedValueProviderRegistration,
} from './providers.js';
export { DI_TOKEN } from '@nextrush/stage-meta';

export {
  Config,
  Injectable,
  Optional,
  Repository,
  Service,
  delay,
  inject,
} from './decorators.js';

export {
  CircularDependencyError,
  DIError,
  DependencyResolutionError,
  InvalidProviderError,
  MissingDependencyMetadataError,
  ModuleVisibilityError,
  formatToken,
} from './errors.js';

export {
  TeardownTimeoutError,
  hasPrototypeOnRequestEnd,
  isOnInit,
  isOnRequestEnd,
  isOnShutdown,
} from './lifecycle.js';

export {
  METADATA_KEYS,
  getConfigPrefix,
  getOptionalParams,
  getServiceScope,
  getServiceType,
  hasServiceMetadata,
  isDelayedToken,
  isMarkedInjectable,
  isParameterOptional,
  markInjectable,
  readDependencies,
  unwrapDelayedToken,
} from './metadata.js';

export { CONTAINER } from './types.js';
export type {
  AbstractConstructor,
  ClassProvider,
  CompileOptions,
  CompiledContainer,
  CompiledRoutePlan,
  ConfigOptions,
  Constructor,
  Container,
  ContainerInspection,
  DefaultTokenProvider,
  DelayedToken,
  DependencySpec,
  FactoryProvider,
  InferToken,
  InferTokens,
  InjectionDescriptor,
  InstanceDecoratorMeta,
  InstanceVisitor,
  ModuleVisibilityNode,
  OnInit,
  OnRequestEnd,
  OnShutdown,
  Provider,
  ProviderInspection,
  RegisterOptions,
  RequestScope,
  RouteAllocationPlan,
  RoutePlanOptions,
  RouteScopedResolver,
  Scope,
  ServiceKind,
  ServiceOptions,
  ShutdownOptions,
  StaticInjectableConstructor,
  SymbolToken,
  Token,
  TokenCarrier,
  TokenInput,
  ValueProvider,
} from './types.js';
