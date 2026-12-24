import type { HttpMethod } from './http';
import type { Runtime } from './runtime';
import type { ExecutionTier, ParamDescriptorIR, SecurityCapability } from './app-ir';
import type { RouteAuthPolicy } from './route-metadata';

export const NEXTRUSH_ERROR_BRAND: unique symbol = Symbol.for('nextrush.error.v1');
export const MIDDLEWARE_META: unique symbol = Symbol.for('nextrush.middleware.meta');
export const INSPECT_PROVIDER: unique symbol = Symbol.for('nextrush.inspect.provider');
export const DOCTOR_PROVIDER: unique symbol = Symbol.for('nextrush.doctor.provider');

export type ErrorSeverity = 'fatal' | 'error' | 'warn' | 'info';

export type KnowledgeState = 'declared' | 'observed' | 'inferred' | 'unknown';

export type TrustSurface = 'dev' | 'ci' | 'ops';

export type CapabilityAccess = 'read-only' | 'in-memory-exec' | 'workspace-write';

export type ReplayabilityLevel = 'metadata-only' | 'fixture-backed' | 'environment-reproduced';

export type SecurityProfile = 'strict-api' | 'public-webhook' | 'internal-service';

export type EpistemicState = 'enforced' | 'declared' | 'opaque';

export type ReceiptStatus = 'PASS' | 'FAIL' | 'NOT_RUN' | 'SKIPPED';

export interface SourceOrigin {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
}

export interface MiddlewareMeta {
  readonly name: string;
  readonly category?: string;
  readonly scope?: string;
  readonly origin?: SourceOrigin;
}

export interface DiagnosticEvidence {
  readonly kind: string;
  readonly reference: string;
  readonly detail?: string;
}

export interface ErrorChainEntry {
  readonly name?: string;
  readonly message: string;
  readonly code?: string;
  readonly relation: 'root' | 'cause' | 'suppressed' | 'aggregate';
}

export interface NextRushErrorEnvelope {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
  readonly traceId?: string;
  readonly timestamp?: string;
  readonly cause?: unknown;
  readonly causeChain?: readonly ErrorChainEntry[];
}

export interface ReproStub {
  readonly method: string;
  readonly path: string;
  readonly headerKeys: readonly string[];
  readonly queryKeys: readonly string[];
  readonly replayability: ReplayabilityLevel;
}

export interface OperatorErrorRecord extends NextRushErrorEnvelope {
  readonly fingerprint: string;
  readonly stage?: string;
  readonly method?: string;
  readonly routePattern?: string;
  readonly reproStub?: ReproStub;
}

export interface NextRushDiagnosticError extends Error {
  readonly [NEXTRUSH_ERROR_BRAND]: true;
  readonly code: string;
  readonly status: number;
  readonly expose: boolean;
  readonly fix?: string;
  readonly hint?: string;
  readonly docs?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
  toJSON(): NextRushErrorEnvelope;
}

export interface MiddlewareIdentity {
  readonly name: string;
  readonly category?: string;
  readonly scope:
    | 'global'
    | 'prefix'
    | 'router'
    | 'group'
    | 'route'
    | 'guard'
    | 'interceptor'
    | 'filter'
    | 'custom';
  readonly state: KnowledgeState;
  readonly origin?: SourceOrigin;
  readonly seq?: number;
}

export interface DoctorCheck {
  readonly id: string;
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly target: string;
  readonly message: string;
  readonly fix: string;
  readonly retryable: boolean;
  readonly docs?: string;
  readonly state?: KnowledgeState;
  readonly confidence?: 'high' | 'medium' | 'low';
  readonly evidence?: readonly DiagnosticEvidence[];
  readonly verifyWith?: string;
}

export interface DoctorReport {
  readonly schema: 'nextrush.doctor.v1';
  readonly status: 'healthy' | 'degraded' | 'unhealthy';
  readonly environment: string;
  readonly service?: string;
  readonly runtime?: 'ephemeral' | 'long-lived';
  readonly summary?: {
    readonly errors: number;
    readonly warnings: number;
    readonly info: number;
  };
  readonly checks: readonly DoctorCheck[];
}

export interface ModelHashes {
  readonly hashAlgorithm: 'sha256';
  readonly semanticHash: string;
  readonly planHash: string;
  readonly apiHash: string;
  readonly topologyHash: string;
  readonly securityHash: string;
  readonly modelHash: string;
}

export interface ApplicationModel {
  readonly schema: 'nextrush.model.v1';
  readonly environment: string;
  readonly ready: boolean;
  readonly hashes: ModelHashes;
  readonly routes: readonly {
    readonly method: HttpMethod | '*';
    readonly path: string;
    readonly mountPrefix?: string;
    readonly state: KnowledgeState;
    readonly origin?: SourceOrigin;
    readonly schemas?: {
      readonly params?: unknown;
      readonly query?: unknown;
      readonly headers?: unknown;
      readonly body?: unknown;
      readonly responses?: Readonly<Record<number, unknown>>;
    };
    readonly middleware: readonly string[];
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly executionTier?: ExecutionTier;
    readonly authPolicy?: RouteAuthPolicy;
    readonly effects?: number;
    readonly securityCapabilities?: readonly SecurityCapability[];
    readonly params?: readonly ParamDescriptorIR[];
    readonly routeSemanticHash?: string;
  }[];
  readonly mounts: readonly {
    readonly prefix: string;
    readonly state: KnowledgeState;
    readonly origin?: SourceOrigin;
    readonly childrenCount: number;
  }[];
  readonly middleware: readonly MiddlewareIdentity[];
  readonly extensions: readonly string[];
  readonly di?: unknown;
  readonly checks: readonly DoctorCheck[];
  readonly missingProviders: readonly string[];
}

export interface WorkspaceProjectModel {
  readonly schema: 'nextrush.project.v1';
  readonly rootDir: string;
  readonly packageManager: 'pnpm' | 'npm' | 'yarn' | 'bun' | 'unknown';
  readonly isEsmModule: boolean;
  readonly lockfileHash?: string;
  readonly entrypoints: readonly string[];
  readonly installedPackages: readonly {
    readonly name: string;
    readonly version: string;
    readonly duplicateVersions?: readonly string[];
  }[];
  readonly typescript?: {
    readonly configPath?: string;
    readonly experimentalDecorators?: boolean;
    readonly emitDecoratorMetadata?: boolean;
    readonly strict?: boolean;
  };
  readonly checks: readonly DoctorCheck[];
}

export interface RouteExplainReport {
  readonly schema: 'nextrush.explain.v1';
  readonly method: string;
  readonly path: string;
  readonly matched: boolean;
  readonly state: KnowledgeState;
  readonly matchedRoute?: {
    readonly method: string;
    readonly pattern: string;
    readonly mountPrefix?: string;
    readonly params: Readonly<Record<string, string>>;
    readonly origin?: SourceOrigin;
  };
  readonly reason:
    | 'MATCHED'
    | 'METHOD_NOT_ALLOWED'
    | 'TRAILING_SLASH_MISMATCH'
    | 'CASE_MISMATCH'
    | 'PREFIX_NOT_MOUNTED'
    | 'DOUBLE_PREFIX_SUSPECT'
    | 'SHADOWED_BY_EARLIER_ROUTE'
    | 'NO_ROUTE';
  readonly allowedMethods?: readonly string[];
  readonly candidates: readonly string[];
  readonly fix?: string;
}

export interface TraceHop {
  readonly index: number;
  readonly name: string;
  readonly stage: string;
  readonly state: KnowledgeState;
  readonly origin?: SourceOrigin;
  readonly enteredPath: string;
  readonly rewrittenPath?: string;
  readonly calledNext: boolean;
  readonly responded: boolean;
  readonly threw: boolean;
  readonly unawaitedNext?: boolean;
  readonly doubleResponse?: boolean;
  readonly hung?: boolean;
  readonly statusBefore: number;
  readonly statusAfter: number;
  readonly headersAdded: Readonly<Record<string, string>>;
  readonly headersModified: Readonly<Record<string, string>>;
  readonly durationMs: number;
}

export interface RequestTraceReport {
  readonly schema: 'nextrush.trace.v1';
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly truncated: boolean;
  readonly originalBytes?: number;
  readonly streaming: boolean;
  readonly ttfbMs?: number;
  readonly eventsCaptured?: number;
  readonly overridesUsed: boolean;
  readonly secretsRedacted: boolean;
  readonly hops: readonly TraceHop[];
  readonly logs: readonly string[];
  readonly attribution?: {
    readonly category: 'VALIDATION_400' | 'AUTH_401_403' | 'ROUTING_404_405' | 'SERVER_5XX';
    readonly culprit?: string;
    readonly origin?: SourceOrigin;
    readonly expectedSchema?: unknown;
    readonly explain?: RouteExplainReport;
    readonly fix?: string;
  };
}

export interface BatchStep {
  readonly method?: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly expect?: {
    readonly status?: number;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: unknown;
  };
  readonly save?: Readonly<Record<string, string>>;
}

export interface BatchStepResult {
  readonly index: number;
  readonly method: string;
  readonly path: string;
  readonly pass: boolean;
  readonly status: number;
  readonly body: unknown;
  readonly truncated: boolean;
  readonly diffs: readonly string[];
  readonly saved?: Readonly<Record<string, unknown>>;
}

export interface BatchRunReport {
  readonly schema: 'nextrush.batch.v1';
  readonly ok: boolean;
  readonly overridesUsed: boolean;
  readonly summary: {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
  };
  readonly steps: readonly BatchStepResult[];
}

export interface ReceiptCheckEntry {
  readonly id: string;
  readonly status: ReceiptStatus;
  readonly durationMs?: number;
  readonly reason?: string;
  readonly detail?: string;
}

export interface VerificationReceipt {
  readonly schema: 'nextrush.receipt.v1';
  readonly ok: boolean;
  readonly capturedAt: string;
  readonly gitCommit?: string;
  readonly dirtyWorktree?: boolean;
  readonly overridesUsed: boolean;
  readonly hashes: ModelHashes;
  readonly baseHashes?: ModelHashes;
  readonly summary: {
    readonly pass: number;
    readonly fail: number;
    readonly notRun: number;
    readonly skipped: number;
  };
  readonly checks: readonly ReceiptCheckEntry[];
}

export interface CapabilityContract {
  readonly schema: 'nextrush.capability.v1';
  readonly id: string;
  readonly pkg: string;
  readonly surface: TrustSurface;
  readonly access: CapabilityAccess;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly outputSchema: Readonly<Record<string, unknown>>;
  readonly sideEffects: readonly string[];
  readonly idempotent: boolean;
  readonly cancellable: boolean;
  readonly defaultMaxBytes?: number;
  readonly defaultTimeoutMs?: number;
  readonly supportedRuntimes: readonly Runtime[];
  readonly stability: 'stable' | 'experimental';
}

export interface AXFragment {
  readonly providerId: string;
  readonly pkg: string;
  readonly version: string;
  readonly state: KnowledgeState;
  readonly data: unknown;
  readonly checks?: readonly DoctorCheck[];
}

export interface AXProvider<TTarget = unknown, TOptions = Record<string, unknown>> {
  readonly id: string;
  readonly pkg: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  inspect(target: TTarget, options?: TOptions): AXFragment | Promise<AXFragment>;
}

export type CliNextActionSafety = 'read-only' | 'in-memory-exec' | 'local-write' | 'network';

export interface CliNextAction {
  readonly id: string;
  readonly by: 'agent' | 'user';
  readonly argv: readonly string[];
  readonly command: string;
  readonly cwd?: string;
  readonly preconditions?: readonly string[];
  readonly why: string;
  readonly expectedOutcome: string;
  readonly safety: CliNextActionSafety;
  readonly idempotent: boolean;
  readonly requiresConfirmation: boolean;
  readonly sideEffects?: readonly string[];
  readonly relatedDiagnostic?: string;
}

export type BenchmarkExecutionMode = 'inproc-loaded' | 'inproc-fresh-process' | 'wire-loopback';

export type BenchmarkVerdict = 'IMPROVED' | 'UNCHANGED' | 'NOISE' | 'REGRESSION' | 'INSUFFICIENT_DATA';

export type BenchmarkConfidence = 'high' | 'moderate' | 'low' | 'insufficient';

export interface MemoryProbeSample {
  readonly heapUsedBytes: number;
  readonly rssBytes?: number;
}

export interface MemoryProbe {
  readonly name: string;
  sample(): MemoryProbeSample;
}

export interface LatencyPercentiles {
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p75Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

export interface LatencyQuality {
  readonly method: 'linear-r7';
  readonly observations: number;
  readonly totalObservations?: number;
  readonly aggregation?: 'single-run' | 'median-of-runs';
  readonly reservoirCapped: boolean;
  readonly reliable: {
    readonly p50: boolean;
    readonly p75: boolean;
    readonly p95: boolean;
    readonly p99: boolean;
  };
  readonly notes: readonly string[];
}

export interface BenchmarkFilteredStats {
  readonly policy: 'tukey-iqr-1.5';
  readonly rps: number;
  readonly meanRps: number;
  readonly stddevRps: number;
  readonly cvPct: number;
  readonly samplesKept: number;
  readonly outliersExcluded: number;
}

export interface BenchmarkMemoryStats {
  readonly boundary?: 'steady-state-post-warmup';
  readonly heapDeltaBytes: number;
  readonly rssDeltaBytes?: number;
  readonly warmupHeapDeltaBytes?: number;
  readonly warmupRssDeltaBytes?: number;
  readonly note?: string;
}

export interface BenchmarkSampleWindow {
  readonly index: number;
  readonly durationMs: number;
  readonly requests: number;
  readonly rps: number;
  readonly errors: number;
  readonly timeouts: number;
  readonly bytesRead: number;
  readonly maxInFlight?: number;
  readonly statusCodes: Readonly<Record<string, number>>;
  readonly latency: LatencyPercentiles;
  readonly outlier?: boolean;
}

export interface ProcessRunRecord {
  readonly runIndex: number;
  readonly medianRps: number;
  readonly meanRps: number;
  readonly withinProcessCvPct: number;
  readonly totalRequests: number;
  readonly errors: number;
  readonly timeouts: number;
  readonly samples: readonly BenchmarkSampleWindow[];
  readonly filtered?: BenchmarkFilteredStats;
  readonly memory?: BenchmarkMemoryStats;
}

export interface BenchmarkRouteQuality {
  readonly samples: number;
  readonly processRepetitions: number;
  readonly minRequestsPerSampleMet: boolean;
  readonly withinProcessCvPct: number;
  readonly betweenProcessCvPct?: number;
  readonly cvPct: number;
  readonly outliersDropped: number;
  readonly outliersFlagged?: number;
  readonly processVarianceCaptured: boolean;
  readonly quickMode: boolean;
  readonly releaseGateEligible: boolean;
  readonly confidence: BenchmarkConfidence;
  readonly warnings: readonly string[];
}

export interface BenchmarkRouteResult {
  readonly method: string;
  readonly path: string;
  readonly rps: number;
  readonly meanRps: number;
  readonly stddevRps: number;
  readonly filtered?: BenchmarkFilteredStats;
  readonly maxInFlight?: number;
  readonly totalRequests: number;
  readonly errors: number;
  readonly errorRate: number;
  readonly timeouts: number;
  readonly truncatedResponses: number;
  readonly streaming: boolean;
  readonly statusCodes: Readonly<Record<string, number>>;
  readonly latency: LatencyPercentiles;
  readonly latencyQuality: LatencyQuality;
  readonly quality: BenchmarkRouteQuality;
  readonly samples: readonly BenchmarkSampleWindow[];
  readonly processRuns: readonly ProcessRunRecord[];
  readonly memory?: BenchmarkMemoryStats;
}

export interface BenchmarkComparabilityKey {
  readonly executionMode: BenchmarkExecutionMode;
  readonly runtime: string;
  readonly runtimeMajor: string;
  readonly platform: string;
  readonly arch: string;
  readonly connections: number;
  readonly durationMs: number;
  readonly samples: number;
  readonly processRepetitions: number;
}

export interface BenchmarkEnvironment {
  readonly comparabilityKey: BenchmarkComparabilityKey;
  readonly runtimeVersion: string;
  readonly osRelease?: string;
  readonly cpuModel?: string;
  readonly cpuCount?: number;
  readonly execArgv?: readonly string[];
  readonly nodeEnv?: string;
  readonly toolVersion?: string;
  readonly frameworkVersion?: string;
  readonly memoryProbeName?: string;
  readonly wireTopology?: {
    readonly serverBridge: 'node-http-to-web-app-request';
    readonly usesAdapterNode: false;
    readonly sharedEventLoop: true;
    readonly clientTransport: 'global-fetch';
  };
  readonly revision?: {
    readonly gitCommit?: string;
    readonly dirtyWorktree?: boolean;
    readonly lockfileHash?: string;
    readonly modelHashes?: ModelHashes;
  };
}

export interface BenchmarkReport {
  readonly schema: 'nextrush.benchmark.v1';
  readonly capturedAt: string;
  readonly executionMode: BenchmarkExecutionMode;
  readonly quickMode: boolean;
  readonly releaseGateEligible: boolean;
  readonly environment: BenchmarkEnvironment;
  readonly config: {
    readonly durationMs: number;
    readonly warmupMs: number;
    readonly minWarmupRequests: number;
    readonly samples: number;
    readonly minRequestsPerSample: number;
    readonly maxSampleDurationMs: number;
    readonly processRepetitions: number;
    readonly connections: number;
    readonly requestTimeoutMs: number;
    readonly maxResponseBodyBytes: number;
    readonly streamingPolicy: 'first-chunk' | 'skip' | 'error';
    readonly maxTotalDurationMs: number;
    readonly maxRequestsPerSample: number;
    readonly maxCvPct: number;
  };
  readonly routes: readonly BenchmarkRouteResult[];
  readonly summary: {
    readonly routesCount: number;
    readonly totalRequests: number;
    readonly totalErrors: number;
    readonly totalTimeouts: number;
    readonly releaseGateEligible: boolean;
    readonly warnings: readonly string[];
  };
  readonly scenarios?: readonly unknown[];
}

export interface BenchmarkRouteDiff {
  readonly method: string;
  readonly path: string;
  readonly verdict: BenchmarkVerdict;
  readonly statisticalUnit: 'process-runs' | 'sample-windows';
  readonly sampleCountBefore: number;
  readonly sampleCountAfter: number;
  readonly beforeRps: number;
  readonly afterRps: number;
  readonly deltaPct: number;
  readonly pValue: number;
  readonly degreesOfFreedom: number;
  readonly ci95: readonly [number, number];
  readonly practicalThresholdPct: number;
  readonly combinedCvPct: number;
  readonly statusRegression: boolean;
  readonly p99Comparable: boolean;
  readonly p99DeltaPct?: number;
  readonly beforeP99Ms: number;
  readonly afterP99Ms: number;
  readonly reasons: readonly string[];
}

export interface BenchmarkDiffReport {
  readonly schema: 'nextrush.benchmark-diff.v1';
  readonly verdict: BenchmarkVerdict;
  readonly comparable: boolean;
  readonly forcedComparison: boolean;
  readonly releaseGateEligible: boolean;
  readonly thresholdPct: number;
  readonly alpha: number;
  readonly comparabilityMismatches: readonly string[];
  readonly environmentWarnings: readonly string[];
  readonly routes: readonly BenchmarkRouteDiff[];
  readonly addedRoutes: readonly string[];
  readonly removedRoutes: readonly string[];
  readonly summary: {
    readonly improved: number;
    readonly unchanged: number;
    readonly noise: number;
    readonly regression: number;
    readonly insufficientData: number;
  };
}

export interface CliSuccessEnvelope<TData = unknown> {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: true;
  readonly command: string;
  readonly data: TData;
  readonly next?: readonly CliNextAction[];
}

export interface CliFailureEnvelope {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: false;
  readonly command: string;
  readonly error: NextRushErrorEnvelope;
  readonly next?: readonly CliNextAction[];
}

export type CliEnvelope<TData = unknown> = CliSuccessEnvelope<TData> | CliFailureEnvelope;
