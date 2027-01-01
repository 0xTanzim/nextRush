import rawData from '../../../data/benchmark-v5.generated.json';

export type SuiteKey =
  | 'bun-fn'
  | 'bun-class'
  | 'node-fn'
  | 'node-class'
  | 'bun-stress'
  | 'node-stress';

export interface BenchmarkFramework {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly version: string;
  readonly role: 'baseline' | 'target' | 'comparison';
  readonly track?: 'fn' | 'cls';
}

export interface OverallRow {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly ratio: number;
  readonly lo: number;
  readonly hi: number;
  readonly wins: number;
  readonly sharedLeads: number;
  readonly rank: number;
}

export interface ScenarioInfo {
  readonly id: string;
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly category: string;
  readonly fairness: 'like-for-like' | 'idiomatic';
  readonly purpose: string;
  readonly fairnessNote: string;
}

export interface CellMeasurement {
  readonly id: string;
  readonly rps: number;
  readonly stddev: number;
  readonly cv: number;
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly p50: string;
  readonly p99: string;
  readonly ratio: number;
  readonly ratioLo: number;
  readonly ratioHi: number;
  readonly rank: number;
  readonly tiedWithNext: boolean;
  readonly non2xx: number;
}

export interface NextRushSuiteData {
  readonly id: SuiteKey;
  readonly label: string;
  readonly runtime: 'bun' | 'node';
  readonly mode: 'release' | 'stress';
  readonly track: 'fn' | 'cls' | 'both';
  readonly runId: string;
  readonly timestamp: string;
  readonly profile: string;
  readonly tool: string;
  readonly durationSec: number;
  readonly runsPerCell: number;
  readonly order: 'rotated' | 'fixed';
  readonly connections: readonly number[];
  readonly primaryConnection: number;
  readonly hardware: string;
  readonly nodeVersion: string;
  readonly nextrushVersion: string;
  readonly frameworks: readonly BenchmarkFramework[];
  readonly overall: readonly OverallRow[];
  readonly overallByConnection: Readonly<Record<string, readonly OverallRow[]>>;
  readonly scenarios: readonly ScenarioInfo[];
  readonly cells: Readonly<Record<string, Readonly<Record<string, readonly CellMeasurement[]>>>>;
}

export interface FastifyRow {
  readonly rank: number;
  readonly id: string;
  readonly rps: number;
  readonly p99Ms: number;
  readonly errs: number;
  readonly tier: 'baseline' | 'minimal' | 'full' | 'specialized';
}

export interface SaltyAomRow {
  readonly rank: number;
  readonly id: string;
  readonly runtime: 'bun' | 'node' | 'deno';
  readonly geomean: number;
  readonly ping: number;
  readonly query: number;
  readonly body: number;
  readonly video: number;
  readonly bundleKb: number | null;
  readonly startupMs: number;
  readonly memBeforeMb: number;
  readonly memAfterMb: number;
  readonly usesStaticRoutes: boolean;
}

export interface BenchmarkV5Dataset {
  readonly schemaVersion: number;
  readonly archiveDir: string;
  readonly rawBundle: {
    readonly filename: string;
    readonly sizeMb: number;
    readonly sha256: string;
  };
  readonly nextrushSuites: Readonly<Record<SuiteKey, NextRushSuiteData>>;
  readonly fastifySuite: {
    readonly meta: {
      readonly machine: string;
      readonly tool: string;
      readonly connections: number;
      readonly pipelining: number;
      readonly durationSec: number;
      readonly nextrushVersion: string;
    };
    readonly get: readonly FastifyRow[];
    readonly post: readonly FastifyRow[];
  };
  readonly saltyaomSuite: {
    readonly meta: {
      readonly machine: string;
      readonly tool: string;
      readonly nextrushVersion: string;
      readonly totalTargets: number;
    };
    readonly rows: readonly SaltyAomRow[];
  };
}

export const BENCHMARK_V5 = rawData as unknown as BenchmarkV5Dataset;

export interface ToneStyle {
  readonly bar: string;
  readonly text: string;
  readonly wash: string;
  readonly border: string;
}

export function frameworkTone(id: string): ToneStyle {
  if (id === 'nextrush-bun' || id === 'nextrush-node' || id === 'nextrush') {
    return {
      bar: 'var(--ds-fn)',
      text: 'var(--ds-fn-text)',
      wash: 'var(--ds-fn-wash)',
      border: 'var(--ds-fn-border)',
    };
  }
  if (id === 'nextrush-bun-class' || id === 'nextrush-node-class' || id === 'nextrush-class') {
    return {
      bar: 'var(--ds-cls)',
      text: 'var(--ds-cls-text)',
      wash: 'var(--ds-cls-wash)',
      border: 'var(--ds-cls-border)',
    };
  }
  if (id === 'fastify') {
    return {
      bar: 'var(--ds-bun)',
      text: 'var(--ds-bun-text)',
      wash: 'var(--ds-bun-wash)',
      border: 'var(--ds-bun-border)',
    };
  }
  if (id === 'elysia-bun' || id === 'elysia' || id === 'elysia-aot') {
    return {
      bar: 'var(--ds-warn)',
      text: 'var(--ds-warn-text)',
      wash: 'var(--ds-warn-wash)',
      border: 'var(--ds-warn-border)',
    };
  }
  if (id === 'hono-bun' || id === 'hono') {
    return {
      bar: 'var(--ds-info)',
      text: 'var(--ds-info-text)',
      wash: 'var(--ds-info-wash)',
      border: 'var(--ds-info-border)',
    };
  }
  if (id === 'nestjs-node' || id === 'nest') {
    return {
      bar: 'var(--ds-err)',
      text: 'var(--ds-err-text)',
      wash: 'var(--ds-err-wash)',
      border: 'var(--ds-err-border)',
    };
  }
  if (id === 'raw-bun' || id === 'raw-node' || id === 'node-http' || id === 'bun') {
    return {
      bar: 'var(--ds-fg-muted)',
      text: 'var(--ds-fg-secondary)',
      wash: 'color-mix(in srgb, var(--ds-fg) 6%, transparent)',
      border: 'var(--ds-line-strong)',
    };
  }
  return {
    bar: 'color-mix(in srgb, var(--ds-fg-subtle) 75%, transparent)',
    text: 'var(--ds-fg-muted)',
    wash: 'color-mix(in srgb, var(--ds-fg) 4%, transparent)',
    border: 'var(--ds-line)',
  };
}

export function isNextRushId(id: string): boolean {
  return id.startsWith('nextrush');
}

export function fmtRps(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function fmtCompactRps(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return Math.round(n).toLocaleString('en-US');
}

export function fmtMs(ms: number): string {
  if (ms < 1) return `${ms.toFixed(2)}ms`;
  if (ms < 10) return `${ms.toFixed(2)}ms`;
  return `${ms.toFixed(1)}ms`;
}
