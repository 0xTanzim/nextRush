import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hasDotSegment } from '../text.js';
import { isIpInCidr, isValidIpv4, parseIpv4Int } from '../net.js';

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

  it('rejects leading-zero IPv4 octets and leading-zero CIDR prefixes consistently', () => {
    expect(isValidIpv4('010.0.0.1')).toBe(false);
    expect(parseIpv4Int('010.0.0.1')).toBeUndefined();
    expect(parseIpv4Int('10.00.0.1')).toBeUndefined();
    expect(isIpInCidr('010.0.0.1', '10.0.0.0/8')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '10.0.0.0/024')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '10.0.0.0/0')).toBe(true);
  });

  it('handles IPv4-mapped IPv6 (dotted and hex) consistently in isIpInCidr', () => {
    expect(isIpInCidr('::ffff:10.0.0.5', '10.0.0.0/24')).toBe(true);
    expect(isIpInCidr('::ffff:a00:5', '10.0.0.0/24')).toBe(true);
    expect(isIpInCidr('::FFFF:10.0.0.5', '10.0.0.0/24')).toBe(true);
    expect(isIpInCidr('::ffff:192.168.1.5', '10.0.0.0/24')).toBe(false);
    expect(isIpInCidr('::ffff:c0a8:105', '10.0.0.0/24')).toBe(false);
    expect(isIpInCidr('::ffff:10.0.0.5', '::ffff:10.0.0.0/120')).toBe(true);
  });

  it('satisfies IPv4 parsing and mapped-IPv6 CIDR parity across generated addresses', async () => {
    await fc.assert(
      fc.property(
        fc.tuple(
          fc.integer({ min: 0, max: 255 }),
          fc.integer({ min: 0, max: 255 }),
          fc.integer({ min: 0, max: 255 }),
          fc.integer({ min: 0, max: 255 })
        ),
        fc.integer({ min: 0, max: 32 }),
        ([a, b, c, d], prefix) => {
          const ip = `${a}.${b}.${c}.${d}`;
          const mappedDotted = `::ffff:${ip}`;
          const hi = ((a << 8) | b).toString(16);
          const lo = ((c << 8) | d).toString(16);
          const mappedHex = `::ffff:${hi}:${lo}`;
          const cidr = `${a}.${b}.0.0/${prefix}`;

          expect(parseIpv4Int(ip) !== undefined).toBe(isValidIpv4(ip));
          const expected = isIpInCidr(ip, cidr);
          expect(isIpInCidr(mappedDotted, cidr)).toBe(expected);
          expect(isIpInCidr(mappedHex, cidr)).toBe(expected);
        }
      ),
      { numRuns: 100, seed: 20261217 }
    );
  });
});
