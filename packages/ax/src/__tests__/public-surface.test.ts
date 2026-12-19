import { describe, expect, expectTypeOf, it } from 'vitest';
import * as axApi from '../index';
import type {
  AppOverrides,
  BatchOptions,
  CompiledIRDiagnostic,
  CompiledRouteDiagnostic,
  DoctorOptions,
  ProjectedStandardSchema,
  SecurityAnalysisOptions,
  SemanticAppProjection,
  SemanticRouteProjection,
  SemanticStageProjection,
  SkippedOptimization,
  SkippedOptimizationCode,
  SnapshotReport,
  TraceOptions,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(axApi).sort();

    const expectedRuntime = [
      'CAPABILITIES',
      'CookieJar',
      'aggregateProcessRuns',
      'analyzeSecurityPolicy',
      'batch',
      'benchmark',
      'buildApplicationModel',
      'canonicalJson',
      'classifyStageEpistemicState',
      'compareBenchmarks',
      'computeModelHash',
      'computePlanHash',
      'computeRouteSemanticHash',
      'computeSemanticHash',
      'context',
      'createReceipt',
      'doctor',
      'effectBitNames',
      'explain',
      'inspect',
      'inspectCompiledIR',
      'inspectCompiledIRReport',
      'middleware',
      'projectRoute',
      'projectStage',
      'projectStandardSchema',
      'sha256Bytes',
      'sha256Hex',
      'snapshot',
      'stageKindName',
      'toSemanticProjection',
      'trace',
      'tree',
      'validateBenchmarkReport',
      'withOverrides',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      AppOverrides,
      BatchOptions,
      CompiledIRDiagnostic,
      CompiledRouteDiagnostic,
      DoctorOptions,
      ProjectedStandardSchema,
      SecurityAnalysisOptions,
      SemanticAppProjection,
      SemanticRouteProjection,
      SemanticStageProjection,
      SkippedOptimization,
      SkippedOptimizationCode,
      SnapshotReport,
      TraceOptions,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
