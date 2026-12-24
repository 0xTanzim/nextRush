import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  encodeLiteralUriSpecials,
  escapeHtml,
  formatBytes,
  hasControlChar,
  hasCtlChar,
  hasDotSegment,
  isNodeReadable,
  isValidUuid,
  isWildcardShadowing,
  matchExplainPattern,
  matchesPatternCaseInsensitive,
  normalizeAxExplainPath,
  normalizeExplainPath,
  parseSizeLimit,
  resolveMountPathEquivalence,
  safeDecodeURIComponent,
  utf8ByteLength,
} from '../text.js';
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

  it('covers text, path normalization, URI encoding, and size-limit edge cases', () => {
    expect(hasDotSegment('/%00/a')).toBe(true);
    expect(hasDotSegment('/%c0%af')).toBe(true);
    expect(hasDotSegment('/%5c')).toBe(true);
    expect(hasDotSegment('/..%5c')).toBe(true);
    expect(hasDotSegment('/safe/path')).toBe(false);

    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);

    expect(safeDecodeURIComponent('plain')).toBe('plain');
    expect(safeDecodeURIComponent('a+b%20c')).toBe('a b c');
    expect(safeDecodeURIComponent('%E0%A4%A')).toBe('%E0%A4%A');

    expect(parseSizeLimit(undefined, 512)).toBe(512);
    expect(parseSizeLimit(100.9, 512)).toBe(100);
    expect(parseSizeLimit('2kb', 512)).toBe(2048);
    expect(parseSizeLimit('1.5mb', 512)).toBe(Math.floor(1.5 * 1024 * 1024));
    expect(parseSizeLimit('1gb', 512)).toBe(1024 * 1024 * 1024);
    expect(() => parseSizeLimit(-1, 512)).toThrow(TypeError);
    expect(() => parseSizeLimit(Number.NaN, 512)).toThrow(TypeError);
    expect(() => parseSizeLimit('bad', 512)).toThrow(TypeError);
    expect(() => parseSizeLimit({} as unknown as string, 512)).toThrow(TypeError);

    expect(formatBytes(Number.NaN)).toBe('NaN');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.00 KB');

    expect(utf8ByteLength('a\u00e9\u20ac\u{1f600}\ud800x')).toBe(1 + 2 + 3 + 4 + 3 + 1);
    expect(isNodeReadable(null)).toBe(false);
    expect(isNodeReadable({ pipe: () => undefined, [Symbol.asyncIterator]: async function* () {} })).toBe(true);

    expect(hasCtlChar('a\tb', true)).toBe(false);
    expect(hasCtlChar('a\tb', false)).toBe(true);
    expect(hasControlChar('ok')).toBe(false);
    expect(hasControlChar('bad\x7f')).toBe(true);

    expect(isWildcardShadowing('/a/*', '/a/*')).toBe(false);
    expect(isWildcardShadowing('/a/b', '/a/b/c')).toBe(false);
    expect(isWildcardShadowing('/a/*', '/a/b')).toBe(true);

    expect(encodeLiteralUriSpecials('/café/🚀/%20/%zz')).toBe('/caf%C3%A9/%F0%9F%9A%80/%20/%25zz');
    expect(resolveMountPathEquivalence('/caf%C3%A9/items', '/café', true)).toBe('/items');
    expect(resolveMountPathEquivalence('/API/Users', '/api', false)).toBe('/Users');
    expect(resolveMountPathEquivalence('/api', '/api', true)).toBe('/');
    expect(resolveMountPathEquivalence('/other', '/api', true)).toBeUndefined();

    expect(normalizeExplainPath('')).toBe('/');
    expect(normalizeExplainPath('users/1/?a=1')).toBe('/users/1');
    expect(normalizeAxExplainPath('https://example.com/v1/items?x=1')).toBe('/v1/items');
    expect(normalizeAxExplainPath('http://[::1')).toBe('http://[::1');
    expect(normalizeAxExplainPath('')).toBe('/');

    expect(matchExplainPattern('/users/', '/users')).toBeNull();
    expect(matchExplainPattern('/users/:id', '/users/42')).toEqual({ id: '42' });
    expect(matchExplainPattern('/files/*rest', '/files/a/b')).toEqual({ '*': 'a/b' });
    expect(matchExplainPattern('/users/list', '/users/other')).toBeNull();

    expect(matchesPatternCaseInsensitive('/Users/:id', '/users/42')).toBe(true);
    expect(matchesPatternCaseInsensitive('/Users/*', '/users/a/b')).toBe(true);
    expect(matchesPatternCaseInsensitive('/users/:id', '/users/42')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/list', '/users/other')).toBe(false);
  });
});
