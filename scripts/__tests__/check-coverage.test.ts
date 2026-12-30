import { describe, expect, it } from 'bun:test';
import { formatCoverageCommandFailure, partitionPackagesByCoverage } from '../check-coverage.ts';

describe('check-coverage diagnostics and partitioning', () => {
  it('preserves full failure output beyond 500 characters without truncation', () => {
    const marker = 'ASSERTION_FAILURE_TAIL_MARKER_XYZ_987';
    const longOutput = `${'x'.repeat(700)}\n${marker}`;
    const formatted = formatCoverageCommandFailure({
      message: 'Command failed with exit code 1',
      stdout: longOutput,
      stderr: 'FAIL packages/core/src/__tests__/sample.test.ts',
    });

    expect(formatted.length).toBeGreaterThan(700);
    expect(formatted).toContain(marker);
    expect(formatted).toContain('FAIL packages/core/src/__tests__/sample.test.ts');
  });

  it('partitions enforced and non-enforced packages disjointly with zero duplicates', () => {
    const sample = [
      { name: '@nextrush/core', dir: 'packages/core', hasTestScript: true },
      { name: '@nextrush/router', dir: 'packages/router', hasTestScript: true },
      { name: '@nextrush/integration-tests', dir: 'packages/integration-tests', hasTestScript: true, isPrivate: true },
    ];
    const { enforced, nonEnforced } = partitionPackagesByCoverage(sample);

    expect(enforced.map((p) => p.name)).toEqual(['@nextrush/core']);
    expect(nonEnforced.map((p) => p.name)).toEqual(['@nextrush/router', '@nextrush/integration-tests']);
  });
});
