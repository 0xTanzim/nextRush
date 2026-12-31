import { describe, expect, expectTypeOf, it } from 'vitest';
import * as axApi from '../index';
import type { ExecutionTier, ParamDescriptorIR, RouteAuthPolicy } from '@nextrush/types';
import type {
  AppOverrides,
  ApplicationModel,
  BatchOptions,
  CompiledIRDiagnostic,
  CompiledRouteDiagnostic,
  DoctorOptions,
  EpistemicState,
  ModelHashes,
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
      'diffModels',
      'doctor',
      'doctorFingerprint',
      'effectBitNames',
      'explain',
      'inspect',
      'inspectCompiledIR',
      'inspectCompiledIRReport',
      'matchExplainPattern',
      'matchesPathPrefix',
      'matrix',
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
      ApplicationModel,
      BatchOptions,
      CompiledIRDiagnostic,
      CompiledRouteDiagnostic,
      DoctorOptions,
      EpistemicState,
      ModelHashes,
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

describe('Public API surface (AX model contracts)', () => {
  it('publishes a closed epistemic-state vocabulary', () => {
    expectTypeOf<EpistemicState>().toEqualTypeOf<'enforced' | 'declared' | 'opaque'>();

    const epistemic: EpistemicState = 'enforced';
    expect(epistemic).toBe('enforced');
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

  it('exposes optional execution facts on model routes', () => {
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
});
