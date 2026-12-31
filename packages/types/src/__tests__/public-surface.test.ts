import { describe, expect, expectTypeOf, it } from 'vitest';
import * as typesApi from '../index';

import type {
  AbstractConstructor,
  AXFragment,
  AdapterContext,
  AdapterContextFactory,
  AllowedMethodsResult,
  AnalyzeIrPass,
  AppIntrospection,
  AppSource,
  AuditableMiddleware,
  BODY_READER,
  BaseStreamWriter,
  BodyReaderCarrier,
  BodySource,
  BodySourceOptions,
  ClassProvider,
  CommonHttpMethod,
  CompileOptions,
  CompiledApp,
  CompiledAppIR,
  CompiledContainer,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledRouteMatch,
  CompiledRoutePlan,
  CompiledSlot,
  ConfigOptions,
  Constructor,
  Container,
  ContainerInspection,
  ContentTypeValue,
  Context,
  ContextOptions,
  ContextState,
  CookieCapability,
  CookieOptions,
  CookiePriority,
  DISPATCH_SETTLED_SYNC,
  DeferredBodyReader,
  DelayedToken,
  DependencySpec,
  DiagnosticEvidence,
  DirectStaticGetTable,
  DirectStaticPostTable,
  DispatchMarkerCarrier,
  DoctorCheck,
  DoctorReport,
  ErrorChainEntry,
  ErrorSeverity,
  ExecutionTier,
  Extension,
  ExtensionContext,
  ExtensionHost,
  FactoryProvider,
  FetchAdapter,
  FetchContext,
  FetchHandler,
  FetchHandlerOptions,
  GlobalStackStages,
  HandlerOptions,
  HttpMethod,
  HttpStatusCode,
  IncomingHeaders,
  InferInput,
  InferOutput,
  InjectionDescriptor,
  InlineRouteContract,
  InstanceDecoratorMeta,
  InstanceVisitor,
  IrDiagnostic,
  IrPass,
  IrPassAnalysisResult,
  IrPassContext,
  IrPassResult,
  LoweringFlagsMask,
  KnowledgeState,
  Logger,
  MetadataContribution,
  Middleware,
  MiddlewareIdentity,
  MiddlewareMeta,
  ModuleVisibilityNode,
  NDJSONStreamWriter,
  NEXTRUSH_ERROR_BRAND,
  Next,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
  NodeStreamLike,
  OUTGOING_RESPONSE,
  OnInit,
  OnRequestEnd,
  OnShutdown,
  OperatorErrorRecord,
  OutgoingHeaders,
  OutgoingResponseHandle,
  ParamConstraintIR,
  ParamConstraintKind,
  ParamDescriptorIR,
  ParsedBody,
  ParsedCookies,
  PipelineStage,
  PlatformId,
  Provider,
  ProviderInspection,
  ProxyTrust,
  QueryParams,
  ROUTE_METADATA,
  RawHttp,
  RegisterOptions,
  ReplayabilityLevel,
  ReproStub,
  RequestScope,
  ResponseBody,
  ResponseHeaders,
  ResponseOptions,
  Route,
  RouteAllocationPlan,
  RouteAuthPolicy,
  RouteCapsMask,
  RouteEntry,
  RouteExplainReport,
  RouteHandler,
  RouteMatch,
  RouteMetaMarker,
  RouteMetadata,
  RouteParam,
  RouteParams,
  RoutePattern,
  RoutePlanOptions,
  RouteScopedResolver,
  RouteTelemetryMeta,
  Router,
  RouterOptions,
  Runtime,
  RuntimeCapabilities,
  RuntimeInfo,
  SECURITY_AUDIT,
  SSEConsumeOptions,
  SSEEvent,
  SSEStreamOptions,
  SSEStreamWriter,
  SameSiteValue,
  Scope,
  SecurityAuditCheck,
  SecurityAuditVerdict,
  SecurityAudited,
  SecurityCapability,
  SecurityProfile,
  ServerAdapter,
  ServerAddress,
  ServerHandle,
  ServiceKind,
  ServiceOptions,
  ShutdownOptions,
  SignedCookieCapability,
  SourceOrigin,
  StageEffectsMask,
  StageIR,
  StageKindValue,
  StageStartOptions,
  StaticInjectableConstructor,
  StandardJSONSchemaConverter,
  StandardJSONSchemaOptions,
  StandardJSONSchemaProps,
  StandardJSONSchemaV1,
  StandardSchemaIssue,
  StandardSchemaPathSegment,
  StandardSchemaProps,
  StandardSchemaResult,
  StandardSchemaV1,
  StreamOptions,
  StreamRun,
  StreamSource,
  TeardownContext,
  TelemetryCarrier,
  TelemetryEnvelopeHooks,
  TelemetryIRPassResult,
  TelemetryObserver,
  TextStreamWriter,
  Token,
  TokenInput,
  TransformIrPass,
  UniversalFetchHandler,
  ValueProvider,
  WebStreamLike,
} from '../index';

describe('Public API surface (pure compile-time package)', () => {
  it('emits zero runtime exports from @nextrush/types', () => {
    expect(Object.keys(typesApi)).toEqual([]);
    expect('ROUTER_DIRECT_DISPATCH' in typesApi).toBe(false);
    expect('TELEMETRY_CONTEXT_KEY' in typesApi).toBe(false);
    expect('HttpStatus' in typesApi).toBe(false);
    expect('HTTP_METHODS' in typesApi).toBe(false);
    expect('ContentType' in typesApi).toBe(false);
    expect('ROUTE_METADATA' in typesApi).toBe(false);
    expect('OUTGOING_RESPONSE' in typesApi).toBe(false);
    expect('NEXTRUSH_ERROR_BRAND' in typesApi).toBe(false);
  });

  it('preserves unique symbol key types used by core interfaces', () => {
    expectTypeOf<Context[typeof OUTGOING_RESPONSE]>().toEqualTypeOf<
      OutgoingResponseHandle | undefined
    >();
    expectTypeOf<BodyReaderCarrier[typeof BODY_READER]>().toEqualTypeOf<
      DeferredBodyReader | undefined
    >();
    expectTypeOf<DispatchMarkerCarrier[typeof DISPATCH_SETTLED_SYNC]>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<RouteMetaMarker[typeof ROUTE_METADATA]>().toEqualTypeOf<MetadataContribution>();
    expectTypeOf<SecurityAudited[typeof SECURITY_AUDIT]>().toEqualTypeOf<SecurityAuditCheck>();
    expectTypeOf<NextRushDiagnosticError[typeof NEXTRUSH_ERROR_BRAND]>().toEqualTypeOf<true>();
    expectTypeOf<'QUERY'>().toExtend<HttpMethod>();
    expectTypeOf<'QUERY'>().toExtend<CommonHttpMethod>();
    expectTypeOf<Router['query']>().toBeFunction();
    expectTypeOf<Router['compileRoutes']>().toBeFunction();
    expectTypeOf<Router['compileMatcher']>().toBeFunction();
    expectTypeOf<RouteMetadata['acceptQuery']>().toEqualTypeOf<readonly string[] | undefined>();
    expectTypeOf<CompiledAppIR['irSchemaVersion']>().toEqualTypeOf<2>();
  });
});

describe('Public API surface (type-only exports, incl. runtime-adapter-contract)', () => {
  it('every listed type-only export remains importable from the barrel', () => {
    type Surface = [
      ServerAdapter<object, object>,
      FetchAdapter<object>,
      AdapterContextFactory<readonly unknown[]>,
      AXFragment,
      AdapterContext,
      AppIntrospection,
      AuditableMiddleware,
      BaseStreamWriter,
      BodySource,
      BodySourceOptions,
      ClassProvider<object>,
      CommonHttpMethod,
      Constructor,
      Container,
      Context,
      ContextOptions,
      ContextState,
      ContentTypeValue,
      DelayedToken,
  DependencySpec,
  DiagnosticEvidence,
      DirectStaticGetTable,
      DirectStaticPostTable,
      DoctorCheck,
      DoctorReport,
      ErrorChainEntry,
      ErrorSeverity,
      Extension,
      ExtensionContext,
      ExtensionHost,
      TeardownContext,
      FactoryProvider<object>,
      FetchContext,
      FetchHandler,
      FetchHandlerOptions,
      HandlerOptions,
      HttpMethod,
      HttpStatusCode,
      InferInput<never>,
      InferOutput<never>,
      IncomingHeaders,
      KnowledgeState,
      Logger,
      LoweringFlagsMask,
      MetadataContribution,
      Middleware,
      MiddlewareIdentity,
      MiddlewareMeta,
      ModuleVisibilityNode,
  NDJSONStreamWriter,
      Next,
      NextRushDiagnosticError,
      NextRushErrorEnvelope,
      NodeStreamLike,
      OnInit,
  OnRequestEnd,
  OnShutdown,
  OperatorErrorRecord,
      OutgoingHeaders,
      OutgoingResponseHandle,
      ParsedBody,
      PipelineStage,
      Provider<object>,
      QueryParams,
      RawHttp,
      RegisterOptions,
      ReplayabilityLevel,
      ReproStub,
      ResponseBody,
      ResponseHeaders,
      ResponseOptions,
      Route,
      RouteEntry,
      RouteExplainReport,
      RouteHandler,
      RouteMatch,
      RouteMetadata,
      RouteMetaMarker,
      RouteParam,
      RouteParams,
      RoutePattern,
      RouteTelemetryMeta,
      Router,
      RouterOptions,
      Runtime,
      RuntimeCapabilities,
      RuntimeInfo,
      Scope,
      SecurityAuditCheck,
      SecurityAudited,
      SecurityAuditVerdict,
      SecurityProfile,
      ServerAddress,
      ServerHandle,
      ServiceOptions,
      SourceOrigin,
      SSEEvent,
      SSEStreamWriter,
      StandardJSONSchemaConverter,
      StandardJSONSchemaOptions,
      StandardJSONSchemaProps,
      StandardJSONSchemaV1,
      StandardSchemaIssue,
      StandardSchemaPathSegment,
      StandardSchemaProps,
      StandardSchemaResult<unknown>,
      StandardSchemaV1,
      StreamRun<BaseStreamWriter>,
      StreamSource<unknown>,
      TelemetryCarrier,
      TelemetryEnvelopeHooks,
      TelemetryIRPassResult,
      TelemetryObserver,
      GlobalStackStages,
      TextStreamWriter,
      Token,
      TokenInput,
      UniversalFetchHandler,
      ValueProvider<object>,
      WebStreamLike,
      AllowedMethodsResult,
      AppSource,
      BodyReaderCarrier,
      CompiledApp,
      CompiledAppIR,
      CompiledMatcher,
      CompiledRouteIR,
      CompiledRouteMatch,
      CompiledSlot,
      CookieCapability,
      CookieOptions,
      CookiePriority,
      DeferredBodyReader,
      DispatchMarkerCarrier,
      ExecutionTier,
      InjectionDescriptor,
  InlineRouteContract,
  InstanceDecoratorMeta,
  InstanceVisitor,
      IrDiagnostic,
      IrPass,
      IrPassContext,
      IrPassResult,
  LoweringFlagsMask,
      AnalyzeIrPass,
      TransformIrPass,
      IrPassAnalysisResult,
      ParamConstraintIR,
      ParamConstraintKind,
      ParamDescriptorIR,
      ParsedCookies,
      PlatformId,
      Provider,
  ProviderInspection,
  ProxyTrust,
      RouteCapsMask,
      RouteAuthPolicy,
      SecurityCapability,
      SSEConsumeOptions,
      SSEStreamOptions,
      SameSiteValue,
      SignedCookieCapability,
      StageIR,
      StageEffectsMask,
      StageKindValue,
      StageStartOptions,
      StreamOptions,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});

describe('Public API surface (AX model and compiler diagnostics)', () => {
  it('publishes closed security-profile vocabulary', () => {
    expectTypeOf<SecurityProfile>().toEqualTypeOf<
      'strict-api' | 'public-webhook' | 'internal-service'
    >();

    const profile: SecurityProfile = 'strict-api';
    expect(profile).toBe('strict-api');

    // @ts-expect-error security profile is a closed union
    const badProfile: SecurityProfile = 'open';
    expect(badProfile).toBe('open');
  });

  it('adds optional confidence to DoctorCheck', () => {
    expectTypeOf<DoctorCheck['confidence']>().toEqualTypeOf<'high' | 'medium' | 'low' | undefined>();
    const check: DoctorCheck = {
      id: 'doctor-1',
      code: 'NR_CHECK',
      severity: 'info',
      target: 'app',
      message: 'checked',
      fix: 'none',
      retryable: false,
      confidence: 'low',
    };
    expect(check.confidence).toBe('low');
    // @ts-expect-error confidence is a closed union
    const badConfidence: DoctorCheck = { ...check, confidence: 'certain' };
    expect(badConfidence.confidence).toBe('certain');
  });

  it('exposes optional diagnostics on CompiledApp', () => {
    expectTypeOf<CompiledApp['diagnostics']>().toEqualTypeOf<
      readonly IrDiagnostic[] | undefined
    >();
    const withDiagnostics: Pick<CompiledApp, 'diagnostics'> = {
      diagnostics: [{ code: 'NR_DIAG', severity: 'warning', message: 'note' }],
    };
    expect(withDiagnostics.diagnostics?.[0]?.code).toBe('NR_DIAG');
    const withoutDiagnostics: Pick<CompiledApp, 'diagnostics'> = {};
    expect(withoutDiagnostics.diagnostics).toBeUndefined();
  });

  it('aligns DI container types with @nextrush/di as a single source of truth', () => {
    expectTypeOf<Constructor<object>>().toEqualTypeOf<new (...args: never[]) => object>();
    expectTypeOf<AbstractConstructor<object>>().toExtend<Token<object>>();
    expectTypeOf<RegisterOptions['multi']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ReturnType<Container['register']>>().toEqualTypeOf<Container>();
    expectTypeOf<Container['compile']>().toBeFunction();
    expectTypeOf<ReturnType<Container['compile']>>().toEqualTypeOf<CompiledContainer>();
    expectTypeOf<Container['isRegistered']>().toEqualTypeOf<(token: TokenInput) => boolean>();
    expectTypeOf<ClassProvider<object>>().toEqualTypeOf<{
      readonly useClass: Constructor<object>;
    }>();
    expectTypeOf<FactoryProvider<object>>().toEqualTypeOf<{
      readonly useFactory: (...deps: unknown[]) => object | Promise<object>;
      readonly inject?: readonly DependencySpec[];
    }>();
    type ExtraDiSurface = [
      ConfigOptions,
      ContainerInspection,
      DelayedToken,
      InjectionDescriptor,
      InstanceDecoratorMeta,
      InstanceVisitor,
      ModuleVisibilityNode,
      OnInit,
      OnRequestEnd,
      OnShutdown,
      ProviderInspection,
      RequestScope,
      RouteAllocationPlan,
      RoutePlanOptions,
      RouteScopedResolver,
      CompiledRoutePlan,
      ServiceKind,
      ShutdownOptions,
      StaticInjectableConstructor,
      CompileOptions,
    ];
    expectTypeOf<ExtraDiSurface>().not.toBeNever();
  });
});
