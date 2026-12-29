import { describe, expect, it } from 'vitest';
import {
  evaluateColdBudget,
  evaluateBundleMeasurement,
  findIsolationViolations,
  findLeakedAxMarkers,
  FORBIDDEN_ROOT_AX_MARKERS,
  type BundleBudgetTarget,
  type BundleMeasurement,
  type ColdRuntimeResult,
  type ForbiddenModuleRule,
} from '../validate-bundle-size.js';

const SAMPLE_TARGET: BundleBudgetTarget = {
  id: 'edge-core-router',
  description: 'Minimal Web-portable core + router app',
  entrySource: "export default 'ok';",
  platform: 'neutral',
  maxMinifiedBytes: 40_000,
  maxGzipBytes: 14_000,
};

describe('findLeakedAxMarkers', () => {
  it('returns empty array when bundle output contains no cold ./ax schema strings', () => {
    const cleanBundle = 'const e={schema:"nextrush.error.v1",status:404};export{e as default};';
    expect(findLeakedAxMarkers(cleanBundle)).toEqual([]);
  });

  it('detects every cold ./ax schema marker leaked into a root production bundle', () => {
    for (const marker of FORBIDDEN_ROOT_AX_MARKERS) {
      const leakyBundle = `function inspect(){return{schema:"${marker}"}}`;
      expect(findLeakedAxMarkers(leakyBundle)).toEqual([marker]);
    }
  });
});

describe('evaluateBundleMeasurement (guardrail negative & positive tests)', () => {
  it('passes when minified and gzip sizes are within budget and zero AX markers leaked', () => {
    const m: BundleMeasurement = {
      id: SAMPLE_TARGET.id,
      minifiedBytes: 24_000,
      gzipBytes: 8_500,
      leakedAxMarkers: [],
    };
    expect(evaluateBundleMeasurement(SAMPLE_TARGET, m)).toEqual([]);
  });

  it('fails with an actionable violation when gzip or minified size exceeds cap', () => {
    const m: BundleMeasurement = {
      id: SAMPLE_TARGET.id,
      minifiedBytes: 45_000,
      gzipBytes: 15_200,
      leakedAxMarkers: [],
    };
    const problems = evaluateBundleMeasurement(SAMPLE_TARGET, m);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('minified size 45000 B exceeds max 40000 B');
    expect(problems[1]).toContain('gzip size 15200 B exceeds max 14000 B');
  });

  it('fails immediately when a cold ./ax engine marker leaks into a root bundle', () => {
    const m: BundleMeasurement = {
      id: SAMPLE_TARGET.id,
      minifiedBytes: 10_000,
      gzipBytes: 4_000,
      leakedAxMarkers: ['nextrush.model.v1', 'nextrush.trace.v1'],
    };
    const problems = evaluateBundleMeasurement(SAMPLE_TARGET, m);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('leaked cold ./ax markers into root bundle');
    expect(problems[0]).toContain('nextrush.model.v1');
  });
});

describe('findIsolationViolations', () => {
  const RULES: readonly ForbiddenModuleRule[] = [
    { label: '@nextrush/stream', pathPattern: /^packages\/stream\/(src|dist)\// },
    { label: 'plan-builder', pathPattern: /packages\/core\/src\/compiler\/plan-builder\.ts$/ },
    { label: './ax', pathPattern: /^packages\/router\/(src|dist)\/ax\.(ts|js)$/ },
  ];
  const REPO_ROOT = '/repo';

  it('passes when forbidden modules are absent from the module graph', () => {
    const inputs = {
      [`${REPO_ROOT}/packages/core/src/index.ts`]: { bytesInOutput: 1_000 },
      [`${REPO_ROOT}/packages/router/src/router.ts`]: { bytesInOutput: 2_000 },
    };
    expect(findIsolationViolations('core-only', RULES, inputs, REPO_ROOT)).toEqual([]);
  });

  it('passes when a forbidden module is parsed but contributes exactly 0 B', () => {
    const inputs = {
      [`${REPO_ROOT}/packages/runtime/src/server.ts`]: { bytesInOutput: 0 },
      [`${REPO_ROOT}/packages/core/src/index.ts`]: { bytesInOutput: 500 },
    };
    const rules: readonly ForbiddenModuleRule[] = [
      { label: '@nextrush/runtime/server', pathPattern: /^packages\/runtime\/(src|dist)\/server\.(ts|js)$/ },
    ];
    expect(findIsolationViolations('edge-adapter', rules, inputs, REPO_ROOT)).toEqual([]);
  });

  it('names the target, leaked module label, offending file, and byte count on a real leak', () => {
    const inputs = {
      [`${REPO_ROOT}/packages/stream/src/index.ts`]: { bytesInOutput: 627 },
      [`${REPO_ROOT}/packages/core/src/compiler/plan-builder.ts`]: { bytesInOutput: 0 },
    };
    const problems = findIsolationViolations('core-only', RULES, inputs, REPO_ROOT);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('core-only');
    expect(problems[0]).toContain('@nextrush/stream');
    expect(problems[0]).toContain('packages/stream/src/index.ts');
    expect(problems[0]).toContain('627 B');
    expect(problems[0]).toContain('expected 0 B');
  });

  it('reports every offending file when one forbidden module leaks through multiple inputs', () => {
    const inputs = {
      [`${REPO_ROOT}/packages/stream/src/run.ts`]: { bytesInOutput: 120 },
      [`${REPO_ROOT}/packages/stream/src/writers.ts`]: { bytesInOutput: 80 },
    };
    const problems = findIsolationViolations('node-root', RULES, inputs, REPO_ROOT);
    expect(problems).toHaveLength(2);
  });

  it('treats a missing bytesInOutput as 0 B and flags dist-form leaks too', () => {
    const inputs = {
      [`${REPO_ROOT}/packages/router/src/ax.ts`]: {},
      [`${REPO_ROOT}/packages/router/dist/ax.js`]: { bytesInOutput: 3_000 },
    };
    const problems = findIsolationViolations('router-leaf', RULES, inputs, REPO_ROOT);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('packages/router/dist/ax.js');
  });
});

describe('evaluateColdBudget', () => {
  const OK_NODE: ColdRuntimeResult = {
    runtime: 'node',
    version: 'v26.15.1',
    medianMs: 4.82,
    minMs: 2.33,
    maxMs: 14.94,
    medianRegMs: 3.18,
    medianCompileMs: 0.82,
    medianBuildMs: 0.85,
    compiledRoutes: 2000,
  };
  const OK_BUN: ColdRuntimeResult = {
    runtime: 'bun',
    version: '1.5.0',
    medianMs: 4.23,
    minMs: 3.17,
    maxMs: 10.42,
    medianRegMs: 2.87,
    medianCompileMs: 1.0,
    medianBuildMs: 0.39,
    compiledRoutes: 2000,
  };

  it('passes when both runtimes stay at or below the 12 ms median cap', () => {
    expect(evaluateColdBudget([OK_NODE, OK_BUN], 12)).toEqual([]);
  });

  it('names the runtime, version, and measured medians when a runtime exceeds the cap', () => {
    const slow: ColdRuntimeResult = { ...OK_NODE, medianMs: 13.5, minMs: 9.1, maxMs: 22.0 };
    const problems = evaluateColdBudget([slow, OK_BUN], 12);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('cold.n1000');
    expect(problems[0]).toContain('node');
    expect(problems[0]).toContain('v26.15.1');
    expect(problems[0]).toContain('13.5');
    expect(problems[0]).toContain('12');
  });

  it('fails safe when a measurement is NaN instead of silently passing', () => {
    const nan: ColdRuntimeResult = { ...OK_NODE, medianMs: Number.NaN };
    const problems = evaluateColdBudget([nan], 12);
    expect(problems).toHaveLength(1);
  });
});
