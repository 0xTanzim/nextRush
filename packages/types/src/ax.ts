export const NEXTRUSH_ERROR_BRAND: unique symbol = Symbol.for('nextrush.error.v1');
export const MIDDLEWARE_META: unique symbol = Symbol.for('nextrush.middleware.meta');
export const INSPECT_PROVIDER: unique symbol = Symbol.for('nextrush.inspect.provider');
export const DOCTOR_PROVIDER: unique symbol = Symbol.for('nextrush.doctor.provider');

export type ErrorSeverity = 'fatal' | 'error' | 'warn' | 'info';

export type KnowledgeState = 'declared' | 'observed' | 'inferred' | 'unknown';

export type ReplayabilityLevel = 'metadata-only' | 'fixture-backed' | 'environment-reproduced';

export type SecurityProfile = 'strict-api' | 'public-webhook' | 'internal-service';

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

export interface AXFragment {
  readonly providerId: string;
  readonly pkg: string;
  readonly version: string;
  readonly state: KnowledgeState;
  readonly data: unknown;
  readonly checks?: readonly DoctorCheck[];
}
