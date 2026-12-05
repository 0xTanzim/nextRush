/**
 * @nextrush/di v4.2 — Zero-dependency, Data-Oriented boot-compiled DI container
 * with zero-slot tree request graphs, compact per-route slot tables, boot-time
 * module visibility enforcement, and RFC-009 / RFC-022 / OnRequestEnd lifecycles.
 */

export { container, createContainer, registerClass } from './container.js';
export { createToken, isToken } from './token.js';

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
  ValueProvider,
} from './types.js';
