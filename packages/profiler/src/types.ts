import type { Context, RouteHandler, RuntimeCapabilities } from '@nextrush/types';

export type ProfilerDriverId = 'node-v8' | 'bun-jsc' | 'deno-v8' | 'none';

export type ProfilerFormat = 'cpuprofile' | 'summary-json' | 'markdown';

export type ProfilerErrorCode =
  | 'TELEMETRY_ENDPOINT_UNPROTECTED'
  | 'DISABLED_IN_PRODUCTION'
  | 'PROFILER_INVALID_CONFIG';

export class ProfilerConfigError extends Error {
  readonly schema = 'nextrush.error.v1' as const;
  readonly status = 500;
  readonly code: ProfilerErrorCode;
  readonly fix: string;
  readonly severity = 'fatal' as const;
  readonly retryable = false as const;
  readonly docs = 'https://nextrush.dev/docs/packages/profiler#errors';

  constructor(code: ProfilerErrorCode, message: string, fix: string) {
    super(`${code}: ${message}\nFix: ${fix}`);
    this.name = 'ProfilerConfigError';
    this.code = code;
    this.fix = fix;
  }

  toJSON(): {
    schema: 'nextrush.error.v1';
    error: ProfilerErrorCode;
    name: string;
    code: ProfilerErrorCode;
    message: string;
    status: number;
    fix: string;
    severity: 'fatal';
    retryable: false;
    docs: string;
  } {
    return {
      schema: this.schema,
      error: this.code,
      name: this.name,
      code: this.code,
      message: this.message,
      status: this.status,
      fix: this.fix,
      severity: this.severity,
      retryable: this.retryable,
      docs: this.docs,
    };
  }
}

export interface ProfileCallFrame {
  readonly functionName: string;
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly scriptId?: string;
}

export interface CpuProfileNode {
  readonly id: number;
  readonly callFrame: ProfileCallFrame;
  readonly hitCount?: number;
  readonly children?: readonly number[];
}

export interface CpuProfile {
  readonly nodes: readonly CpuProfileNode[];
  readonly startTime: number;
  readonly endTime: number;
  readonly samples?: readonly number[];
  readonly timeDeltas?: readonly number[];
}

export interface ProfileHotFrame {
  readonly functionName: string;
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly selfHits: number;
  readonly totalHits: number;
  readonly selfPercent: number;
  readonly totalPercent: number;
}

export interface HeapStatsSnapshot {
  readonly heapUsed: number;
  readonly heapTotal: number;
  readonly external?: number;
  readonly rss?: number;
  readonly arrayBuffers?: number;
  readonly totalHeapSize?: number;
  readonly usedHeapSize?: number;
  readonly heapSizeLimit?: number;
  readonly mallocedMemory?: number;
  readonly objectCount?: number;
}

export interface EventLoopDelaySnapshot {
  readonly minMs: number;
  readonly maxMs: number;
  readonly meanMs: number;
  readonly p50Ms: number;
  readonly p99Ms: number;
}

export interface ProfileSummary {
  readonly schemaVersion: '1.0';
  readonly driver: ProfilerDriverId;
  readonly runtime: string;
  readonly durationMs: number;
  readonly totalSamples: number;
  readonly topSelfFrames: readonly ProfileHotFrame[];
  readonly topTotalFrames: readonly ProfileHotFrame[];
  readonly heap?: HeapStatsSnapshot;
  readonly eventLoopDelayMs?: EventLoopDelaySnapshot;
  readonly traceId?: string;
  readonly spanId?: string;
}

export interface UnsupportedProfileResult {
  readonly supported: false;
  readonly reason: 'EPHEMERAL_EDGE_ISOLATE' | 'PROFILER_UNAVAILABLE';
  readonly runtime: string;
  readonly driver: 'none';
  readonly recommendation: string;
  readonly cause?: unknown;
  readonly errorCode?: string;
}

export interface SupportedProfileResult {
  readonly supported: true;
  readonly driver: Exclude<ProfilerDriverId, 'none'>;
  readonly runtime: string;
  readonly durationMs: number;
  readonly format: ProfilerFormat;
  readonly profile?: CpuProfile;
  readonly summary: ProfileSummary;
  readonly markdown?: string;
  readonly heap?: HeapStatsSnapshot;
  readonly eventLoopDelayMs?: EventLoopDelaySnapshot;
  readonly traceId?: string;
  readonly spanId?: string;
}

export type ProfileCaptureResult = SupportedProfileResult | UnsupportedProfileResult;

export interface ProfileCaptureOptions {
  readonly durationMs?: number;
  readonly samplingIntervalUs?: number;
  readonly format?: ProfilerFormat;
  readonly topN?: number;
  readonly signal?: AbortSignal;
  readonly traceId?: string;
  readonly spanId?: string;
}

export interface ProfilerDriver {
  readonly id: ProfilerDriverId;
  readonly supported: boolean;
  captureCpuProfile(options?: ProfileCaptureOptions): Promise<ProfileCaptureResult>;
  sampleHeapStats(): Promise<HeapStatsSnapshot | undefined>;
  sampleEventLoopDelay?(durationMs?: number): Promise<EventLoopDelaySnapshot | undefined>;
}

export interface SmapsRollup {
  readonly pssBytes: number;
  readonly privateDirtyBytes: number;
  readonly sharedCleanBytes: number;
}

export interface MemorySample {
  readonly timestampMs: number;
  readonly rss: number;
  readonly heapTotal: number;
  readonly heapUsed: number;
  readonly external: number;
  readonly arrayBuffers: number;
  readonly pssBytes?: number;
  readonly privateDirtyBytes?: number;
  readonly sharedCleanBytes?: number;
  readonly traceId?: string;
  readonly spanId?: string;
}

export type MemoryDiagnosis =
  | 'healthy'
  | 'managed-heap-leak'
  | 'native-allocator-fragmentation';

export interface HeapSlopeReport {
  readonly healthy: boolean;
  readonly diagnosis: MemoryDiagnosis;
  readonly consecutiveIncreases: number;
  readonly requiredConsecutive: number;
  readonly slopeBytesPerSample: number;
  readonly sampleCount: number;
  readonly latest?: MemorySample;
  readonly recommendation?: string;
}

export interface WatchdogOptions {
  readonly sampleIntervalMs?: number;
  readonly consecutiveSlopeThreshold?: number;
  readonly minSlopeBytesPerSample?: number;
  readonly maxSamples?: number;
  readonly sampleFn?: () => Promise<MemorySample | undefined> | MemorySample | undefined;
  readonly readSmapsRollup?: () => Promise<SmapsRollup | undefined> | SmapsRollup | undefined;
  readonly autoStart?: boolean;
  readonly onProfileTrigger?: (report: HeapSlopeReport) => void | Promise<void>;
  readonly getTraceContext?: () => { readonly traceId?: string; readonly spanId?: string } | undefined;
  readonly onSampleError?: (err: unknown) => void;
}

export type CheckFn = (signal?: AbortSignal) => boolean | Promise<boolean>;

export interface WatchdogInstance {
  sample(): Promise<MemorySample | undefined>;
  start(): void;
  stop(): void;
  healthCheck(): CheckFn;
  heapSlopeReport(): HeapSlopeReport;
  getSamples(): readonly MemorySample[];
}

export type HeapSnapshotObjectCount = Readonly<Record<string, number>>;

export interface HeapDiffEntry {
  readonly name: string;
  readonly count1: number;
  readonly count2: number;
  readonly count3: number;
  readonly delta12: number;
  readonly delta23: number;
  readonly persistentGrowth: number;
}

export interface HeapDiffReport {
  readonly totalPersistentTypes: number;
  readonly entries: readonly HeapDiffEntry[];
  readonly summary: string;
}

export interface ProfilerHandlerOptions {
  readonly allowInProduction?: boolean;
  readonly environment?: string;
  readonly maxCaptureDurationMs?: number;
  readonly cooldownMs?: number;
  readonly authorize?: (ctx: Context) => boolean | Promise<boolean>;
  readonly now?: () => number;
}

export interface ProfilerOptions extends ProfilerHandlerOptions {
  readonly watchdog?: WatchdogOptions;
  readonly driver?: ProfilerDriver;
  readonly capabilities?: RuntimeCapabilities;
  readonly runtime?: string;
}

export interface ProfilerInstance {
  readonly driver: ProfilerDriver;
  readonly watchdog: WatchdogInstance;
  capture(options?: ProfileCaptureOptions): Promise<ProfileCaptureResult>;
  healthCheck(): CheckFn;
  heapSlopeReport(): HeapSlopeReport;
  handler(options?: ProfilerHandlerOptions): RouteHandler;
  shutdown(): void;
}
