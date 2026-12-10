import type { HttpMethod } from './http';
import type { Runtime } from './runtime';

export const NEXTRUSH_ERROR_BRAND: unique symbol = Symbol.for('nextrush.error.v1');
export const MIDDLEWARE_META: unique symbol = Symbol.for('nextrush.middleware.meta');
export const INSPECT_PROVIDER: unique symbol = Symbol.for('nextrush.inspect.provider');
export const DOCTOR_PROVIDER: unique symbol = Symbol.for('nextrush.doctor.provider');
export const AX_CAPTURE: unique symbol = Symbol.for('nextrush.ax.capture');

export type ErrorSeverity = 'fatal' | 'error' | 'warn' | 'info';

export type KnowledgeState = 'declared' | 'observed' | 'inferred' | 'unknown';

export type TrustSurface = 'dev' | 'ci' | 'ops';

export type CapabilityAccess = 'read-only' | 'in-memory-exec' | 'workspace-write';

export type ReplayabilityLevel = 'metadata-only' | 'fixture-backed' | 'environment-reproduced';

export type ReceiptStatus = 'PASS' | 'FAIL' | 'NOT_RUN' | 'SKIPPED';

export interface SourceOrigin {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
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

export interface CliSuccessEnvelope<TData = unknown> {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: true;
  readonly command: string;
  readonly data: TData;
}

export interface CliFailureEnvelope {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: false;
  readonly command: string;
  readonly error: NextRushErrorEnvelope;
}

export type CliEnvelope<TData = unknown> = CliSuccessEnvelope<TData> | CliFailureEnvelope;
