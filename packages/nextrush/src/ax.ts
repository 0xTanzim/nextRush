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
export const analyzeSecurityPolicy = ax.analyzeSecurityPolicy;
export const batch = ax.batch;
export const benchmark = ax.benchmark;
export const buildApplicationModel = ax.buildApplicationModel;
export const canonicalJson = ax.canonicalJson;
export const classifyStageEpistemicState = ax.classifyStageEpistemicState;
export const compareBenchmarks = ax.compareBenchmarks;
export const computeModelHash = ax.computeModelHash;
export const computePlanHash = ax.computePlanHash;
export const computeRouteSemanticHash = ax.computeRouteSemanticHash;
export const computeSemanticHash = ax.computeSemanticHash;
export const context = ax.context;
export const createReceipt = ax.createReceipt;
export const diffModels = ax.diffModels;
export const doctor = ax.doctor;
export const doctorFingerprint = ax.doctorFingerprint;
export const effectBitNames = ax.effectBitNames;
export const explain = ax.explain;
export const inspect = ax.inspect;
export const inspectCompiledIR = ax.inspectCompiledIR;
export const inspectCompiledIRReport = ax.inspectCompiledIRReport;
export const matchExplainPattern = ax.matchExplainPattern;
export const matchesPathPrefix = ax.matchesPathPrefix;
export const matrix = ax.matrix;
export const middleware = ax.middleware;
export const projectRoute = ax.projectRoute;
export const projectStage = ax.projectStage;
export const projectStandardSchema = ax.projectStandardSchema;
export const sha256Bytes = ax.sha256Bytes;
export const sha256Hex = ax.sha256Hex;
export const snapshot = ax.snapshot;
export const stageKindName = ax.stageKindName;
export const toSemanticProjection = ax.toSemanticProjection;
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
  DoctorCheckGroup,
  DoctorFailOn,
  DoctorFormat,
  DoctorOptions,
  DoctorRatchetResult,
  DoctorReportWithRatchet,
  FilterOptions,
  FilteredInspection,
  GroupedDoctorReport,
  InspectOptions,
  InspectSection,
  MatrixOptions,
  MiddlewareReport,
  ModelDiffReport,
  ModelHashKey,
  ProjectedStandardSchema,
  ReceiptOptions,
  RouteDiffSummary,
  RouteModificationDiff,
  SecurityAnalysisOptions,
  SecurityMatrixReport,
  SecurityMatrixRow,
  SecurityMatrixSummary,
  SemanticAppProjection,
  SemanticRouteProjection,
  SemanticStageProjection,
  SkippedOptimization,
  SkippedOptimizationCode,
  SnapshotOptions,
  SnapshotReport,
  TraceOptions,
  TreeReport,
} from '@nextrush/ax';
