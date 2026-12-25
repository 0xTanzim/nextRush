import { describe, expect, expectTypeOf, it } from 'vitest';
import * as typesApi from '../index';

import type {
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
  CompiledApp,
  CompiledAppIR,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledRouteMatch,
  CompiledSlot,
  Constructor,
  Container,
  ContentTypeValue,
  Context,
  ContextOptions,
  ContextState,
  CookieCapability,
  CookieOptions,
  CookiePriority,
  DISPATCH_SETTLED_SYNC,
  DeferredBodyReader,
  DiagnosticEvidence,
  DirectStaticGetTable,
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
  InlineRouteContract,
  IrDiagnostic,
  IrPass,
  IrPassAnalysisResult,
  IrPassContext,
  IrPassResult,
  KnowledgeState,
  Logger,
  MetadataContribution,
  Middleware,
  MiddlewareIdentity,
  MiddlewareMeta,
  NDJSONStreamWriter,
  NEXTRUSH_ERROR_BRAND,
  Next,
  NextRushDiagnosticError,
  NextRushErrorEnvelope,
  NodeStreamLike,
  OUTGOING_RESPONSE,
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
  ProxyTrust,
  QueryParams,
  ROUTE_METADATA,
  RawHttp,
  RegisterOptions,
  ReplayabilityLevel,
  ReproStub,
  ResponseBody,
  ResponseHeaders,
  ResponseOptions,
  Route,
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
  ServiceOptions,
  SignedCookieCapability,
  SourceOrigin,
  StageEffectsMask,
  StageIR,
  StageKindValue,
  StageStartOptions,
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
      DiagnosticEvidence,
      DirectStaticGetTable,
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
      MetadataContribution,
      Middleware,
      MiddlewareIdentity,
      MiddlewareMeta,
      NDJSONStreamWriter,
      Next,
      NextRushDiagnosticError,
      NextRushErrorEnvelope,
      NodeStreamLike,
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
      InlineRouteContract,
      IrDiagnostic,
      IrPass,
      IrPassContext,
      IrPassResult,
      AnalyzeIrPass,
      TransformIrPass,
      IrPassAnalysisResult,
      ParamConstraintIR,
      ParamConstraintKind,
      ParamDescriptorIR,
      ParsedCookies,
      PlatformId,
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
});
