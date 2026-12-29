import { describe, expect, it } from 'bun:test';
import {
  evaluateChangesetGuard,
  isReleaseImpactingPackageChange,
} from '../validate-changeset-guard.ts';

describe('validate-changeset-guard', () => {
  it('fails when release-impacting package files change without a changeset (matches CI run 52544474288)', () => {
    const result = evaluateChangesetGuard([
      'package.json',
      'packages/class/agent-manifest.json',
      'packages/testing/agent-manifest.json',
      'apps/website/src/generated/agent-spec.json',
    ]);
    expect(result.ok).toBe(false);
    expect(result.hasChangeset).toBe(false);
    expect(result.impactingFiles).toEqual([
      'packages/class/agent-manifest.json',
      'packages/testing/agent-manifest.json',
    ]);
  });

  it('passes when a changeset file accompanies release-impacting package changes', () => {
    const result = evaluateChangesetGuard([
      'packages/class/agent-manifest.json',
      '.changeset/sync-ax-manifests.md',
    ]);
    expect(result.ok).toBe(true);
    expect(result.hasChangeset).toBe(true);
  });

  it('ignores docs, tests, and .changeset/README.md', () => {
    expect(isReleaseImpactingPackageChange('packages/core/README.md')).toBe(false);
    expect(isReleaseImpactingPackageChange('packages/core/src/__tests__/foo.test.ts')).toBe(false);
    expect(isReleaseImpactingPackageChange('packages/core/src/foo.spec.ts')).toBe(false);
    expect(
      evaluateChangesetGuard([
        'packages/core/src/foo.ts',
        '.changeset/README.md',
      ]).ok,
    ).toBe(false);
    expect(
      evaluateChangesetGuard([
        'packages/core/README.md',
        'packages/core/src/__tests__/foo.test.ts',
        'docs/roadmap.md',
      ]).ok,
    ).toBe(true);
  });
});
