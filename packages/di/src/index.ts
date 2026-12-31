export { createContainer, registerClass } from './container.js';
export { createToken, isToken, unwrapToken } from './token.js';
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
  DelayedToken,
  DependencySpec,
  FactoryProvider,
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
  Token,
  TokenCarrier,
  TokenInput,
  ValueProvider,
} from './types.js';
