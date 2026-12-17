import { describe, expect, expectTypeOf, it } from 'vitest';
import * as axApi from '../index';
import type {
  AppOverrides,
  BatchOptions,
  CompiledIRDiagnostic,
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
      'batch',
      'benchmark',
      'buildApplicationModel',
      'compareBenchmarks',
      'computeModelHash',
      'context',
      'createReceipt',
      'doctor',
      'explain',
      'inspect',
      'inspectCompiledIR',
      'middleware',
      'snapshot',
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
      SnapshotReport,
      TraceOptions,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
