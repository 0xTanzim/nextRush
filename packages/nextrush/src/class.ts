// @nextrush/class and @nextrush/di are optional peer dependencies of `nextrush`.
// Dynamic imports let this try/catch surface an actionable install error instead
// of a raw module-linking failure; type-only re-exports remain static.
import { describeMissingClassPeerError } from './class-peer-guard.js';

type DiModule = typeof import('@nextrush/di');
type ClassModule = typeof import('@nextrush/class');

let di: DiModule;
let cls: ClassModule;

try {
  di = await import('@nextrush/di');
  cls = await import('@nextrush/class');
} catch (err) {
  const guardedMessage = describeMissingClassPeerError(err);
  throw guardedMessage ? new Error(guardedMessage, { cause: err }) : err;
}

export const CONTAINER = di.CONTAINER;
export const DI_TOKEN = di.DI_TOKEN;
export const CircularDependencyError = di.CircularDependencyError;
export const Config = di.Config;
export const assertValidToken = di.assertValidToken;
export const createContainer = di.createContainer;
export const createToken = di.createToken;
export const delay = di.delay;
export const DIError = di.DIError;
export const DependencyResolutionError = di.DependencyResolutionError;
export const hasPrototypeOnRequestEnd = di.hasPrototypeOnRequestEnd;
export const inject = di.inject;
export const Injectable = di.Injectable;
export const InvalidProviderError = di.InvalidProviderError;
export const isToken = di.isToken;
export const MissingDependencyMetadataError = di.MissingDependencyMetadataError;
export const ModuleVisibilityError = di.ModuleVisibilityError;
export const normalizeProviderInput = di.normalizeProviderInput;
export const Optional = di.Optional;
export const provideClass = di.provideClass;
export const provideFactory = di.provideFactory;
export const provideValue = di.provideValue;
export const Repository = di.Repository;
export const Service = di.Service;
export const TeardownTimeoutError = di.TeardownTimeoutError;
export const unwrapToken = di.unwrapToken;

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
  NormalizedProviderRegistration,
  Provider,
  ProviderInspection,
  RequestScope,
  RouteAllocationPlan,
  RoutePlanOptions,
  RouteScopedResolver,
  Scope,
  ServiceOptions,
  ShutdownOptions,
  SymbolToken,
  Token,
  TokenCarrier,
  TokenInput,
  TypedClassProviderRegistration,
  TypedFactoryProviderRegistration,
  TypedProviderRegistration,
  TypedValueProviderRegistration,
  ValueProvider,
} from '@nextrush/di';

export const AcceptQuery = cls.AcceptQuery;
export const All = cls.All;
export const AuthPolicy = cls.AuthPolicy;
export const Body = cls.Body;
export const Catch = cls.Catch;
export const ClassError = cls.ClassError;
export const compileRoute = cls.compileRoute;
export const compileValidator = cls.compileValidator;
export const Controller = cls.Controller;
export const createMetadataDecorator = cls.createMetadataDecorator;
export const createParamDecorator = cls.createParamDecorator;
export const defineController = cls.defineController;
export const Module = cls.Module;
export const ModuleCollisionError = cls.ModuleCollisionError;
export const Ctx = cls.Ctx;
export const Delete = cls.Delete;
export const Deprecated = cls.Deprecated;
export const DuplicateRouteError = cls.DuplicateRouteError;
export const Endpoint = cls.Endpoint;
export const Get = cls.Get;
export const GuardEffects = cls.GuardEffects;
export const getCatchErrors = cls.getCatchErrors;
export const getControllerMetadata = cls.getControllerMetadata;
export const GuardForbiddenError = cls.GuardForbiddenError;
export const GuardNotFoundError = cls.GuardNotFoundError;
export const GuardUnauthorizedError = cls.GuardUnauthorizedError;
export const Head = cls.Head;
export const Header = cls.Header;
export const HttpCode = cls.HttpCode;
export const HttpQuery = cls.HttpQuery;
export const isStandardSchema = cls.isStandardSchema;
export const LazyGuardContext = cls.LazyGuardContext;
export const normalizePath = cls.normalizePath;
export const Options = cls.Options;
export const Param = cls.Param;
export const Patch = cls.Patch;
export const Post = cls.Post;
export const Public = cls.Public;
export const Put = cls.Put;
export const Query = cls.Query;
export const Redirect = cls.Redirect;
export const Returns = cls.Returns;
export const SetHeader = cls.SetHeader;
export const SetMetadata = cls.SetMetadata;
export const Span = cls.Span;
export const Metric = cls.Metric;
export const NoTrace = cls.NoTrace;
export const Summary = cls.Summary;
export const Tags = cls.Tags;
export const UseGuard = cls.UseGuard;
export const UseFilter = cls.UseFilter;
export const UseInterceptor = cls.UseInterceptor;
export const UseMiddleware = cls.UseMiddleware;
export const Validate = cls.Validate;
export const Validated = cls.Validated;
export const validated = cls.validated;
export const ValidationError = cls.ValidationError;
export const isOnInit = cls.isOnInit;
export const isOnRequestEnd = cls.isOnRequestEnd;
export const isOnShutdown = cls.isOnShutdown;
export const formatInspectionMermaid = cls.formatInspectionMermaid;
export const formatInspectionText = cls.formatInspectionText;
export const isDynamicModule = cls.isDynamicModule;
export const getModuleMetadata = cls.getModuleMetadata;
export const registerControllers = cls.registerControllers;
export const registerModule = cls.registerModule;
export const registerModuleAsync = cls.registerModuleAsync;
export const ROUTE_CONTEXT = cls.ROUTE_CONTEXT;
export const ROUTE_METADATA = cls.ROUTE_METADATA;

export type {
  AppLike,
  ApplicationGraph,
  ApplicationInspection,
  AsyncModuleInput,
  CanActivate,
  CompiledRoute,
  ControllerDefinitionInput,
  ControllerMetadata,
  DualClassAndMethodDecorator,
  DualClassDecorator,
  DualMethodDecorator,
  DynamicModule,
  ErrorConstructor,
  ExceptionFilter,
  ExtensionLike,
  FilterInput,
  GuardContext,
  GuardEffectName,
  GuardEffectsOptions,
  GuardFn,
  GuardInput,
  HttpMethod,
  InspectionCheck,
  Interceptor,
  InterceptorFn,
  InterceptorInput,
  MetricDecoratorOptions,
  MetricMetadata,
  MiddlewareFn,
  ModuleInput,
  ModuleInspection,
  ModuleMetadata,
  ModuleProviderInput,
  OnInit,
  OnRequestEnd,
  OnShutdown,
  ParamDescriptor,
  ParamSource,
  ProviderRegistration,
  RedirectMetadata,
  RegisterOptions,
  RegisteredApplication,
  RouteAuthPolicy,
  RouteContext,
  RouteDefinitionInput,
  RouteDocMetadata,
  RouteHandler,
  RouteInspection,
  RouteMetadata,
  RouteOptions,
  RouteValidationConfig,
  SpanDecoratorOptions,
  SpanMetadata,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
  ValidateOptions,
  ValidationInput,
  ValidationTargetSpec,
} from '@nextrush/class';
