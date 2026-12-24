import { describe, expect, expectTypeOf, it } from 'vitest';
import * as typesApi from '../index';
import * as symbolsApi from '../symbols';

import {
  AX_CAPTURE,
  BODY_READER,
  CAUGHT_ERROR_KEY,
  DISPATCH_SETTLED_SYNC,
  DOCTOR_PROVIDER,
  DYNAMIC_OVERFLOW_ROUTE_ID,
  INSPECT_PROVIDER,
  IR_COMPILER_VERSION,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  NEXTRUSH_ERROR_BRAND,
  OUTGOING_RESPONSE,
  ROUTE_METADATA,
  ROUTE_PATH_RESTORE_KEY,
  SECURITY_AUDIT,
  SECURITY_CAPABILITIES,
  SET_TRUSTED_HEADERS,
  STAGE_KIND,
  STAGE_SECURITY_CAPABILITIES,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CARRIER_KEY,
  UNMATCHED_ROUTE_ID,
  UNTRACEABLE_TRACE_ID,
  RAW_ABORTED_KEY,
  RAW_CLOSE_TARGET_KEY,
  RAW_SIGNAL_KEY,
  INGRESS_TIME_KEY,
  TIMED_OUT_KEY,
  TRY_SKIP_UNCOMPRESSED,
  SKIP_ON_BODYLESS,
} from '../index';

import type {
  AXFragment,
  AXProvider,
  AdapterContext,
  AdapterContextFactory,
  ApplicationModel,
  AuditableMiddleware,
  BaseStreamWriter,
  BatchRunReport,
  BatchStep,
  BatchStepResult,
  BodySource,
  BodySourceOptions,
  CapabilityAccess,
  CapabilityContract,
  ClassProvider,
  CliEnvelope,
  CliFailureEnvelope,
  CliSuccessEnvelope,
  CommonHttpMethod,
  Constructor,
  Container,
  Context,
  ContextOptions,
  ContextState,
  ContentTypeValue,
  DiagnosticEvidence,
  DoctorCheck,
  DoctorReport,
  EpistemicState,
  ErrorChainEntry,
  ErrorSeverity,
  Extension,
  ExtensionContext,
  ExtensionHost,
  TeardownContext,
  FactoryProvider,
  FetchAdapter,
  FetchContext,
  FetchHandler,
  FetchHandlerOptions,
  GlobalStackStages,
  HandlerOptions,
  HttpMethod,
  HttpStatusCode,
  InferOutput,
  IncomingHeaders,
  KnowledgeState,
  Logger,
  MetadataContribution,
  Middleware,
  MiddlewareIdentity,
  ModelHashes,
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
  Provider,
  QueryParams,
  RawHttp,
  ReceiptCheckEntry,
  ReceiptStatus,
  RegisterOptions,
  ReplayabilityLevel,
  ReproStub,
  RequestTraceReport,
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
  ServerAdapter,
  ServerAddress,
  ServerHandle,
  ServiceOptions,
  SourceOrigin,
  SSEEvent,
  SSEStreamWriter,
  StandardSchemaIssue,
  StandardSchemaPathSegment,
  StandardSchemaProps,
  StandardSchemaResult,
  StandardSchemaV1,
  StreamRun,
  StreamSource,
  TelemetryCarrier,
  TelemetryEnvelopeHooks,
  TelemetryIRPassResult,
  TelemetryObserver,
  TextStreamWriter,
  Token,
  TraceHop,
  TrustSurface,
  UniversalFetchHandler,
  ValueProvider,
  VerificationReceipt,
  WebStreamLike,
  AllowedMethodsResult,
  AppSource,
  BenchmarkComparabilityKey,
  BenchmarkConfidence,
  BenchmarkDiffReport,
  BenchmarkEnvironment,
  BenchmarkExecutionMode,
  BenchmarkFilteredStats,
  BenchmarkMemoryStats,
  BenchmarkReport,
  BenchmarkRouteDiff,
  BenchmarkRouteQuality,
  BenchmarkRouteResult,
  BenchmarkSampleWindow,
  BenchmarkVerdict,
  BodyReaderCarrier,
  CliNextAction,
  CliNextActionSafety,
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
  LatencyPercentiles,
  LatencyQuality,
  MemoryProbe,
  MemoryProbeSample,
  ParamConstraintIR,
  ParamConstraintKind,
  ParamDescriptorIR,
  ParsedCookies,
  PlatformId,
  ProcessRunRecord,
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
  WorkspaceProjectModel,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', async () => {
    const actualExports = Object.keys(typesApi).sort();

    const expectedRuntime = [
      'AX_CAPTURE',
      'CURRENT_IR_SCHEMA_VERSION',
      'IR_COMPILER_VERSION',
      'ContentType',
      'DOCTOR_PROVIDER',
      'HTTP_METHODS',
      'HttpStatus',
      'INSPECT_PROVIDER',
      'MIDDLEWARE_META',
      'NEXTRUSH_ERROR_BRAND',
      'ROUTE_METADATA',
      'ROUTE_PATH_RESTORE_KEY',
      'OUTGOING_RESPONSE',
      'SECURITY_AUDIT',
      'SECURITY_AUDITS_KEY',
      'ROUTES_OWNER_KEY',
      'ROUTES_OWNERS_KEY',
      'DISPATCH_SETTLED_SYNC',
      'BODY_READER',
      'CLASS_OBSERVED_KEY',
      'SET_TRUSTED_HEADERS',
      'UNMATCHED_ROUTE_ID',
      'DYNAMIC_OVERFLOW_ROUTE_ID',
      'TELEMETRY_CARRIER_KEY',
      'MIDDLEWARE_NAME_KEY',
      'STREAM_OBSERVER_KEY',
      'RAW_ABORTED_KEY',
      'RAW_SIGNAL_KEY',
      'RAW_CLOSE_TARGET_KEY',
      'INGRESS_TIME_KEY',
      'UNTRACEABLE_TRACE_ID',
      'EFFECTS_FORBIDDEN_AFTER_HANDLER',
      'EXECUTION_TIERS',
      'ROUTE_AUTH_POLICIES',
      'ROUTE_CAPS_ALL_MASK',
      'RouteCaps',
      'SECURITY_CAPABILITIES',
      'SECURITY_CORE_EFFECTS_MASK',
      'SECURITY_OBSERVED_EFFECTS_MASK',
      'SECURITY_PARITY_EFFECTS_MASK',
      'SKIP_BODYLESS_FORBIDDEN_EFFECTS_MASK',
      'STAGE_EFFECTS',
      'STAGE_EFFECTS_ALL_MASK',
      'STAGE_KIND',
      'STAGE_SECURITY_CAPABILITIES',
      'StageEffects',
      'StageKind',
      'CAUGHT_ERROR_KEY',
      'SKIP_ON_BODYLESS',
      'TIMED_OUT_KEY',
      'TRY_SKIP_UNCOMPRESSED',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(Object.keys(symbolsApi).length).toBeGreaterThanOrEqual(20);
    for (const val of Object.values(symbolsApi)) {
      expect(typeof val).toBe('symbol');
    }
    expectTypeOf<'QUERY'>().toExtend<HttpMethod>();
    expectTypeOf<'QUERY'>().toExtend<CommonHttpMethod>();
    expectTypeOf<Router['query']>().toBeFunction();
    expectTypeOf<RouteMetadata['acceptQuery']>().toEqualTypeOf<readonly string[] | undefined>();
    expect(IR_COMPILER_VERSION).toBe(2);
    expectTypeOf(IR_COMPILER_VERSION).toEqualTypeOf<2>();
    expect(ROUTE_METADATA).toBe(Symbol.for('nextrush.route.metadata'));
    expect(OUTGOING_RESPONSE).toBe(Symbol.for('nextrush.outgoing.response'));
    expect(DISPATCH_SETTLED_SYNC).toBe(Symbol.for('nextrush.dispatch.settledSync'));
    expect(SECURITY_AUDIT).toBe(Symbol.for('nextrush.security.audit'));
    expect(BODY_READER).toBe(Symbol.for('@nextrush/body-reader'));
    expect(SET_TRUSTED_HEADERS).toBe(Symbol.for('nr.th'));
    expect(STAGE_KIND).toBe(Symbol.for('nextrush.stageKind'));
    expect(STAGE_SECURITY_CAPABILITIES).toBe(Symbol.for('nextrush.stageSecurityCapabilities'));
    expect(SECURITY_CAPABILITIES).toHaveLength(7);
    expect(ROUTE_PATH_RESTORE_KEY).toBe(Symbol.for('nr.routePathRestore'));
    expect(SKIP_ON_BODYLESS).toBe(Symbol.for('nextrush.skipOnBodyless'));
    expect(UNMATCHED_ROUTE_ID).toBe(0);
    expect(DYNAMIC_OVERFLOW_ROUTE_ID).toBe(1);
    expect(TELEMETRY_CARRIER_KEY).toBe(Symbol.for('nr.telemetryCarrier'));
    expect(MIDDLEWARE_NAME_KEY).toBe(Symbol.for('nr.mwName'));
    expect(STREAM_OBSERVER_KEY).toBe(Symbol.for('nr.streamObs'));
    expect(RAW_ABORTED_KEY).toBe(Symbol.for('nr.rawAborted'));
    expect(RAW_SIGNAL_KEY).toBe(Symbol.for('nr.rawSignal'));
    expect(RAW_CLOSE_TARGET_KEY).toBe(Symbol.for('nr.rawCloseTarget'));
    expect(INGRESS_TIME_KEY).toBe(Symbol.for('nr.ingressMs'));
    expect(CAUGHT_ERROR_KEY).toBe(Symbol.for('nr.caughtError'));
    expect(TIMED_OUT_KEY).toBe(Symbol.for('nr.timedOut'));
    expect(TRY_SKIP_UNCOMPRESSED).toBe(Symbol.for('nr.skipZ'));
    expect('ROUTER_DIRECT_DISPATCH' in typesApi).toBe(false);
    expectTypeOf<typesApi.Router['compileRoutes']>().toBeFunction();
    expectTypeOf<typesApi.Router['compileMatcher']>().toBeFunction();
    expect(UNTRACEABLE_TRACE_ID).toBe('00000000000000000000000000000000');
    expect(NEXTRUSH_ERROR_BRAND).toBe(Symbol.for('nextrush.error.v1'));
    expect(MIDDLEWARE_META).toBe(Symbol.for('nextrush.middleware.meta'));
    expect(INSPECT_PROVIDER).toBe(Symbol.for('nextrush.inspect.provider'));
    expect(DOCTOR_PROVIDER).toBe(Symbol.for('nextrush.doctor.provider'));
    expect(AX_CAPTURE).toBe(Symbol.for('nextrush.ax.capture'));
  });
});

describe('Public API surface (type-only exports, incl. runtime-adapter-contract)', () => {
  it('every other listed type-only export remains importable from the barrel', () => {
    type Surface = [
      ServerAdapter<object, object>,
      FetchAdapter<object>,
      AdapterContextFactory<readonly unknown[]>,
      AXFragment,
      AXProvider,
      AdapterContext,
      ApplicationModel,
      AuditableMiddleware,
      BaseStreamWriter,
      BatchRunReport,
      BatchStep,
      BatchStepResult,
      BodySource,
      BodySourceOptions,
      CapabilityAccess,
      CapabilityContract,
      ClassProvider<object>,
      CliEnvelope,
      CliFailureEnvelope,
      CliSuccessEnvelope,
      CommonHttpMethod,
      Constructor,
      Container,
      Context,
      ContextOptions,
      ContextState,
      ContentTypeValue,
      DiagnosticEvidence,
      DoctorCheck,
      DoctorReport,
      EpistemicState,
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
      InferOutput<never>,
      IncomingHeaders,
      KnowledgeState,
      Logger,
      MetadataContribution,
      Middleware,
      MiddlewareIdentity,
      ModelHashes,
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
      ReceiptCheckEntry,
      ReceiptStatus,
      RegisterOptions,
      ReplayabilityLevel,
      ReproStub,
      RequestTraceReport,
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
      TraceHop,
      TrustSurface,
      UniversalFetchHandler,
      ValueProvider<object>,
      VerificationReceipt,
      WebStreamLike,
      AllowedMethodsResult,
      AppSource,
      BenchmarkComparabilityKey,
      BenchmarkConfidence,
      BenchmarkDiffReport,
      BenchmarkEnvironment,
      BenchmarkExecutionMode,
      BenchmarkFilteredStats,
      BenchmarkMemoryStats,
      BenchmarkReport,
      BenchmarkRouteDiff,
      BenchmarkRouteQuality,
      BenchmarkRouteResult,
      BenchmarkSampleWindow,
      BenchmarkVerdict,
      BodyReaderCarrier,
      CliNextAction,
      CliNextActionSafety,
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
      LatencyPercentiles,
      LatencyQuality,
      MemoryProbe,
      MemoryProbeSample,
      ParamConstraintIR,
      ParamConstraintKind,
      ParamDescriptorIR,
      ParsedCookies,
      PlatformId,
      ProcessRunRecord,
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
      WorkspaceProjectModel,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});

describe('Public API surface (AX model and compiler diagnostics)', () => {
  it('publishes closed security-profile and epistemic-state vocabularies', () => {
    expectTypeOf<SecurityProfile>().toEqualTypeOf<
      'strict-api' | 'public-webhook' | 'internal-service'
    >();
    expectTypeOf<EpistemicState>().toEqualTypeOf<'enforced' | 'declared' | 'opaque'>();

    const profile: SecurityProfile = 'strict-api';
    const epistemic: EpistemicState = 'enforced';
    expect(profile).toBe('strict-api');
    expect(epistemic).toBe('enforced');

    // @ts-expect-error security profile is a closed union
    const badProfile: SecurityProfile = 'open';
    expect(badProfile).toBe('open');
    // @ts-expect-error epistemic state is a closed union
    const badEpistemic: EpistemicState = 'assumed';
    expect(badEpistemic).toBe('assumed');
  });

  it('requires the algorithm and full digest set on ModelHashes', () => {
    expectTypeOf<ModelHashes['hashAlgorithm']>().toEqualTypeOf<'sha256'>();
    expectTypeOf<ModelHashes['semanticHash']>().toEqualTypeOf<string>();
    expectTypeOf<ModelHashes['planHash']>().toEqualTypeOf<string>();

    const hashes: ModelHashes = {
      hashAlgorithm: 'sha256',
      semanticHash: 'semantic',
      planHash: 'plan',
      apiHash: 'api',
      topologyHash: 'topology',
      securityHash: 'security',
      modelHash: 'model',
    };
    expect(hashes.hashAlgorithm).toBe('sha256');
    expect(hashes.semanticHash).toBe('semantic');

    // @ts-expect-error hashAlgorithm only admits sha256
    const badAlgorithm: ModelHashes = { ...hashes, hashAlgorithm: 'md5' };
    expect(badAlgorithm.hashAlgorithm).toBe('md5');
    // @ts-expect-error semanticHash is required
    const missingSemantic: ModelHashes = {
      hashAlgorithm: 'sha256',
      planHash: 'plan',
      apiHash: 'api',
      topologyHash: 'topology',
      securityHash: 'security',
      modelHash: 'model',
    };
    expect('semanticHash' in missingSemantic).toBe(false);
    // @ts-expect-error planHash is required
    const missingPlan: ModelHashes = {
      hashAlgorithm: 'sha256',
      semanticHash: 'semantic',
      apiHash: 'api',
      topologyHash: 'topology',
      securityHash: 'security',
      modelHash: 'model',
    };
    expect('planHash' in missingPlan).toBe(false);
  });

  it('adds optional confidence to DoctorCheck and execution facts to model routes', () => {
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

    type RouteModel = ApplicationModel['routes'][number];
    expectTypeOf<RouteModel['executionTier']>().toEqualTypeOf<ExecutionTier | undefined>();
    expectTypeOf<RouteModel['authPolicy']>().toEqualTypeOf<RouteAuthPolicy | undefined>();
    expectTypeOf<RouteModel['effects']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<RouteModel['params']>().toEqualTypeOf<readonly ParamDescriptorIR[] | undefined>();
    expectTypeOf<RouteModel['routeSemanticHash']>().toEqualTypeOf<string | undefined>();

    const routeModel: RouteModel = {
      method: 'GET',
      path: '/users/:id',
      state: 'declared',
      middleware: [],
      executionTier: 'route-first-lean',
      authPolicy: 'authenticated',
      effects: 3,
      params: [{ name: 'id', segmentIndex: 1 }],
      routeSemanticHash: 'route-hash',
    };
    expect(routeModel.executionTier).toBe('route-first-lean');
    expect(routeModel.authPolicy).toBe('authenticated');
    expect(routeModel.params?.[0]?.name).toBe('id');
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

