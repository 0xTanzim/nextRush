import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_ROOT_AX_MARKERS,
  evaluateBundleMeasurement,
  findLeakedAxMarkers,
  type BundleBudgetTarget,
  type BundleMeasurement,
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
