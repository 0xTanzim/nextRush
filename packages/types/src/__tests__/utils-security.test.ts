import { describe, expect, it } from 'vitest';
import { hasDotSegment, isIpInCidr } from '../utils';

describe('Web-pure utils security invariants', () => {
  it('rejects dot segments preceded by encoded slashes (%2f / %2F) while allowing benign decoys', () => {
    expect(hasDotSegment('/foo%2f..')).toBe(true);
    expect(hasDotSegment('/%2f..')).toBe(true);
    expect(hasDotSegment('/a%2f%2e%2e')).toBe(true);
    expect(hasDotSegment('/a%2F.%2F')).toBe(true);
    expect(hasDotSegment('/%2ehidden')).toBe(false);
    expect(hasDotSegment('/files/v1..2/report%2F2026.pdf')).toBe(false);
    expect(hasDotSegment('/files/%252e%252fadmin')).toBe(false);
  });

  it('fails closed in isIpInCidr on empty, whitespace, or non-digit CIDR prefixes', () => {
    expect(isIpInCidr('1.2.3.4', '10.0.0.0/')).toBe(false);
    expect(isIpInCidr('1.2.3.4', '10.0.0.0/ ')).toBe(false);
    expect(isIpInCidr('1.2.3.4', '10.0.0.0/1e1')).toBe(false);
    expect(isIpInCidr('2001:db8::1', '::1/')).toBe(false);
    expect(isIpInCidr('10.0.0.5', '10.0.0.0/24')).toBe(true);
    expect(isIpInCidr('192.168.1.1', '10.0.0.0/24')).toBe(false);
  });
});
