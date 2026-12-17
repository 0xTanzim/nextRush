import { NextRushError } from '@nextrush/errors';
import { describeMissingAxPeerError } from './ax-peer-guard.js';

type AxModule = typeof import('@nextrush/ax');

let ax: AxModule;

try {
  ax = await import('@nextrush/ax');
} catch (err) {
  const guardedMessage = describeMissingAxPeerError(err);
  if (guardedMessage === null) throw err;
  throw new NextRushError(guardedMessage, {
    code: 'AX_PEER_MISSING',
    status: 500,
    cause: err,
  });
}

export const CAPABILITIES = ax.CAPABILITIES;
export const CookieJar = ax.CookieJar;
export const aggregateProcessRuns = ax.aggregateProcessRuns;
export const batch = ax.batch;
export const benchmark = ax.benchmark;
export const buildApplicationModel = ax.buildApplicationModel;
export const compareBenchmarks = ax.compareBenchmarks;
export const computeModelHash = ax.computeModelHash;
export const context = ax.context;
export const createReceipt = ax.createReceipt;
export const doctor = ax.doctor;
export const explain = ax.explain;
export const inspect = ax.inspect;
export const inspectCompiledIR = ax.inspectCompiledIR;
export const middleware = ax.middleware;
export const snapshot = ax.snapshot;
export const trace = ax.trace;
export const tree = ax.tree;
export const validateBenchmarkReport = ax.validateBenchmarkReport;
export const withOverrides = ax.withOverrides;

export type {
  AggregateProcessRunsOptions,
  AgentContextReport,
  AppOverrides,
  BatchOptions,
  BenchmarkCompareOptions,
  BenchmarkOptions,
  BenchmarkTarget,
  CompiledIRDiagnostic,
  CompiledRouteDiagnostic,
  ContextOptions,
  FilterOptions,
  FilteredInspection,
  InspectOptions,
  InspectSection,
  MiddlewareReport,
  ReceiptOptions,
  SnapshotOptions,
  SnapshotReport,
  TraceOptions,
  TreeReport,
} from '@nextrush/ax';
