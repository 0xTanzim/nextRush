import { describe, expect, it } from 'vitest';
import { canonicalizePath, hasDotSegment } from '../canonicalize';

const REJECTED = [
  '/a/../b',
  '/a/./b',
  '/%2e',
  '/%2e%2e',
  '/a/%2e/b',
  '/a/%2E/b',
  '/a/%2e%2e/b',
  '/a/%2E%2E/b',
  '/a/%2e%2E/b',
  '/a/.%2e/b',
  '/a/%2e./b',
  '/a/.%2E/b',
  '/a/%2E./b',
  '/a/%2e%2e',
  '/a/%2e%2e/',
];

const ACCEPTED = [
  '/a/b',
  '/a/...',
  '/a/%2e%2e%2e',
  '/archive.tar.gz',
  '/a/..hidden',
  '/a/.hidden',
  '/a/%2ehidden',
  '/a/..hidden.txt',
  '/a/%252e%252e/b',
  '/a/%2e%2eb',
  '/a/%2',
  '/a/%2f',
  '/a/%2E%2e%2Fb',
];

describe('canonicalizePath rejects every encoded spelling of a dot segment', () => {
  it.each(REJECTED)('rejects %s', (target) => {
    expect(canonicalizePath(target, false, false).rejected).toBe(true);
  });

  it.each(ACCEPTED)('accepts %s', (target) => {
    expect(canonicalizePath(target, false, false).rejected).toBe(false);
  });

  it('reports the request target itself for a rejected path', () => {
    const result = canonicalizePath('/Files/%2e%2e/Admin', false, false);
    expect(result.rejected).toBe(true);
    expect(result.path).toBe('/Files/%2e%2e/Admin');
    expect(result.valuePath).toBe('/Files/%2e%2e/Admin');
  });

  it('keeps the canonical form for an accepted path that contains dots', () => {
    const result = canonicalizePath('/Files/archive.tar.gz', false, false);
    expect(result.rejected).toBe(false);
    expect(result.path).toBe('/files/archive.tar.gz');
  });
});

describe('hasDotSegment is the single definition of a dot segment', () => {
  it('matches the decoded form, not the spelling', () => {
    expect(hasDotSegment('/%2e')).toBe(true);
    expect(hasDotSegment('/%2e%2e')).toBe(true);
    expect(hasDotSegment('/a/.%2E/')).toBe(true);
    expect(hasDotSegment('/files/%c0%af')).toBe(true);
    expect(hasDotSegment('/files/%C1%9C')).toBe(true);
    expect(hasDotSegment('/files/%00')).toBe(true);
    expect(hasDotSegment('/files/\\')).toBe(true);
  });

  it('does not match a segment that only starts with a dot or a percent', () => {
    expect(hasDotSegment('/..hidden')).toBe(false);
    expect(hasDotSegment('/%2ehidden')).toBe(false);
    expect(hasDotSegment('/%252e%252e')).toBe(false);
    expect(hasDotSegment('/archive.tar.gz')).toBe(false);
  });

  it('answers a long run of near-miss segments without rejecting any', () => {
    const decoys = `/${'%2e%2e%2e/'.repeat(4000)}a`;
    expect(decoys.length).toBeGreaterThan(36000);
    expect(hasDotSegment(decoys)).toBe(false);
  });
});
