import type { DOCTOR_PROVIDER, INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { DoctorCheck, Extension, ExtensionContext, ScopeNode, TeardownContext } from '@nextrush/types';
import type { DayMatch, ScheduleKind } from './cron.js';
import type { EveryMs, Instant } from './engine.js';
import type { Occurrence } from './occurrence.js';

export type MaybePromise<T> = T | Promise<T>;
export type When = string | EveryMs;
export type TriggerMode = 'auto' | 'manual' | EveryMs;
export type OverlapPolicy = 'skip' | 'allow';
export type MissedPolicy = 'once' | 'skip';
export type JobScope = 'global' | 'tenant';

export interface ScheduleRun extends Occurrence {
  readonly signal: AbortSignal;
  readonly state: Record<string | symbol, unknown>;
}

export type ScheduleHandler = (run: ScheduleRun) => unknown;
export type ClaimFn = (occurrence: Occurrence, ttlMs: number, signal: AbortSignal) => MaybePromise<boolean>;
export type DispatchFn = (occurrence: Occurrence, signal: AbortSignal) => MaybePromise<unknown>;

export interface ScheduleTenant {
  readonly tenantId: string;
  readonly path?: readonly ScopeNode[];
  readonly version?: number;
  readonly region?: string;
  readonly cell?: string;
}

export interface TenantBinding<T extends ScheduleTenant = ScheduleTenant> {
  resolve(tenantId: string, signal: AbortSignal): MaybePromise<T | null | undefined>;
  readonly run?: <R>(tenant: T | undefined, fn: () => R) => R;
}

export type SkipReason = 'overlap' | 'claimed' | 'missed' | 'tenant-inactive';

export type ScheduleOutcome =
  | { readonly status: 'completed' | 'dispatched'; readonly id: string }
  | { readonly status: 'skipped'; readonly id: string; readonly reason: SkipReason };

export interface ScheduleEvent {
  readonly type: 'completed' | 'dispatched' | 'skipped' | 'failed' | 'drain-timeout';
  readonly job?: string;
  readonly id?: string;
  readonly reason?: SkipReason;
  readonly code?: string;
  readonly error?: unknown;
}

export interface ScheduleOptions<T extends ScheduleTenant = ScheduleTenant> {
  readonly tz?: string;
  readonly trigger?: TriggerMode;
  readonly claim?: ClaimFn;
  readonly dispatch?: DispatchFn;
  readonly tenants?: TenantBinding<T>;
  readonly needs?: readonly string[];
  readonly drainTimeoutMs?: number;
  readonly onEvent?: (event: ScheduleEvent) => void;
}

export interface JobOptions {
  readonly tz?: string;
  readonly overlap?: OverlapPolicy;
  readonly missed?: MissedPolicy;
  readonly timeoutMs?: number;
  readonly dayMatch?: DayMatch;
  readonly scope?: JobScope;
}

export interface TickInput {
  readonly at?: Instant;
  readonly since?: Instant;
  readonly dispatch?: DispatchFn;
  readonly signal?: AbortSignal;
}

export interface TriggerInput {
  readonly at?: Instant;
  readonly tenantId?: string;
  readonly key?: string;
  readonly tz?: string;
  readonly dispatch?: DispatchFn;
  readonly signal?: AbortSignal;
}

export interface ExecuteInput {
  readonly signal?: AbortSignal;
}

export interface ExplainOptions {
  readonly from?: Instant;
  readonly count?: number;
}

export interface ScheduleJobSnapshot {
  readonly job: string;
  readonly when: When;
  readonly kind: ScheduleKind | 'external';
  readonly tz: string;
  readonly overlap: OverlapPolicy;
  readonly missed: MissedPolicy;
  readonly scope: JobScope;
}

export interface ScheduleSnapshot {
  readonly tz: string;
  readonly trigger: TriggerMode;
  readonly seams: { readonly claim: boolean; readonly dispatch: boolean; readonly tenants: boolean };
  readonly jobs: readonly ScheduleJobSnapshot[];
}

export interface ScheduleExplanationEntry {
  readonly id: string;
  readonly at: number;
  readonly utc: string;
  readonly local: string;
  readonly offsetMinutes: number;
  readonly slot: string;
  readonly adjustment?: 'gap' | 'fold';
}

export interface ScheduleExplanation {
  readonly job: string;
  readonly tz: string;
  readonly kind: ScheduleKind | 'external';
  readonly entries: readonly ScheduleExplanationEntry[];
}

export interface Scheduler extends Extension<{ readonly schedule: Scheduler }> {
  readonly name: 'schedule';
  readonly cron: (job: string, when: When, handler: ScheduleHandler, options?: JobOptions) => Scheduler;
  readonly start: () => void;
  readonly stop: () => Promise<void>;
  readonly tick: (input?: TickInput) => Promise<readonly ScheduleOutcome[]>;
  readonly trigger: (job: string, input?: TriggerInput) => Promise<ScheduleOutcome>;
  readonly execute: (message: unknown, input?: ExecuteInput) => Promise<ScheduleOutcome>;
  readonly inspect: () => ScheduleSnapshot;
  readonly explain: (job: string, options?: ExplainOptions) => ScheduleExplanation;
  readonly setup: (ctx: ExtensionContext) => void;
  readonly onServe: () => void;
  readonly destroy: (ctx?: TeardownContext) => Promise<void>;
  readonly [INSPECT_PROVIDER]: () => ScheduleSnapshot;
  readonly [DOCTOR_PROVIDER]: () => readonly DoctorCheck[];
}
