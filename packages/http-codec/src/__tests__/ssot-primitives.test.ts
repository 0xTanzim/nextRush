import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createLazyAls } from '../als.js';
import { assertHeaderSafe } from '../http.js';
import { scanJsonDepthAndEscape } from '../json.js';
import {
  hasEscapedProtoRisk,
  hasForbiddenProtoKeyDeep,
  isForbiddenProtoKey,
} from '../metadata.js';
import { isValidCidrOrIp, isValidClientIp, normalizeCanonicalIp } from '../net.js';
import {
  getCachedDecoder,
  joinNormalizedPath,
  safeDecodeSegment,
  setBoundedLru,
} from '../text.js';

function referenceScanJson(input: string, maxDepth: number): {
  depthExceeded: boolean;
  maxDepthSeen: number;
  hasProtoRisk: boolean;
} {
  let depth = 0;
  let maxDepthSeen = 0;
  let inString = false;
  let hasProtoRisk = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inString) {
      if (ch === '\\') {
        if (input.slice(i, i + 4) === '\\u00') hasProtoRisk = true;
        i += 1;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      depth += 1;
      if (depth > maxDepthSeen) maxDepthSeen = depth;
    } else if (ch === '}' || ch === ']') {
      if (depth > 0) depth -= 1;
    }
  }
  if (
    input.includes('__proto__') ||
    input.includes('constructor') ||
    input.includes('prototype')
  ) {
    hasProtoRisk = true;
  }
  return {
    depthExceeded: maxDepthSeen > maxDepth,
    maxDepthSeen,
    hasProtoRisk,
  };
}

describe('createLazyAls', () => {
  it('isolates stores across concurrent async invocations', async () => {
    const als = createLazyAls<{ readonly id: string }>();
    expect(als.isAvailable()).toBe(true);
    expect(als.getStore()).toBeUndefined();

    const results = await Promise.all(
      ['alpha', 'beta', 'gamma'].map(
        (id) =>
          new Promise<string>((resolve) => {
            als.run({ id }, () => {
              setTimeout(() => {
                resolve(als.getStore()?.id ?? 'missing');
              }, id === 'alpha' ? 15 : 5);
            });
          })
      )
    );

    expect(als.isUsed()).toBe(true);
    expect(results).toEqual(['alpha', 'beta', 'gamma']);
    expect(als.getStore()).toBeUndefined();
  });

  it('falls back safely when AsyncLocalStorage is unavailable', () => {
    const g = globalThis as {
      AsyncLocalStorage?: unknown;
      process?: { getBuiltinModule?: unknown };
    };
    const origAls = g.AsyncLocalStorage;
    const origProc = g.process;
    const origGetBuiltin = origProc?.getBuiltinModule;
    try {
      g.AsyncLocalStorage = undefined;
      if (origProc !== undefined) {
        origProc.getBuiltinModule = undefined;
      }
      const als = createLazyAls<{ readonly id: string }>();
      expect(als.isAvailable()).toBe(false);
      expect(als.get()).toBeUndefined();
      expect(als.getStore()).toBeUndefined();
      const out = als.run({ id: 'fallback' }, () => 'ran-directly');
      expect(out).toBe('ran-directly');
      expect(als.isUsed()).toBe(false);
    } finally {
      g.AsyncLocalStorage = origAls;
      if (origProc !== undefined) {
        origProc.getBuiltinModule = origGetBuiltin;
      }
    }
  });
});

describe('prototype-key guards', () => {
  it('identifies forbidden prototype keys accurately', () => {
    expect(isForbiddenProtoKey('__proto__')).toBe(true);
    expect(isForbiddenProtoKey('constructor')).toBe(true);
    expect(isForbiddenProtoKey('prototype')).toBe(true);
    expect(isForbiddenProtoKey('proto')).toBe(false);
    expect(isForbiddenProtoKey('5 > 3')).toBe(false);
    expect(isForbiddenProtoKey('name')).toBe(false);
  });

  it('detects forbidden own keys deeply across objects, arrays, and cycles', () => {
    const protoObj = JSON.parse('{"a":[{"__proto__":{"admin":true}}]}') as unknown;
    expect(hasForbiddenProtoKeyDeep(protoObj)).toBe(true);
    expect(hasForbiddenProtoKeyDeep({ ok: [{ constructor: { prototype: { x: 1 } } }] })).toBe(true);
    expect(hasForbiddenProtoKeyDeep({ ok: [{ prototype: 1 }] })).toBe(true);
    expect(hasForbiddenProtoKeyDeep({ msg: '5 > 3', list: [1, { name: 'safe' }] })).toBe(false);

    const cyclic: Record<string, unknown> = { safe: true };
    cyclic.self = cyclic;
    expect(hasForbiddenProtoKeyDeep(cyclic)).toBe(false);
    expect(hasForbiddenProtoKeyDeep(null)).toBe(false);
    expect(hasForbiddenProtoKeyDeep('__proto__')).toBe(false);
  });

  it('flags escaped and raw prototype risk strings without false-positiving benign text', () => {
    expect(hasEscapedProtoRisk('{"\\u005f\\u005fproto__":{"admin":true}}')).toBe(true);
    expect(hasEscapedProtoRisk('{"__proto__":1}')).toBe(true);
    expect(hasEscapedProtoRisk('{"constructor":{}}')).toBe(true);
    expect(hasEscapedProtoRisk('{"prototype":{}}')).toBe(true);
    expect(hasEscapedProtoRisk('{"text":"5 > 3"}')).toBe(false);
    expect(hasEscapedProtoRisk('{"text":"\\u0020"}')).toBe(true);
    expect(hasForbiddenProtoKeyDeep(JSON.parse('{"text":"\\u0020"}'))).toBe(false);
  });

  it('matches the forbidden key invariant across seeded arbitrary strings and objects', async () => {
    await fc.assert(
      fc.property(
        fc.string(),
        fc.oneof(fc.constant('__proto__'), fc.constant('constructor'), fc.constant('prototype'), fc.string()),
        (safeVal, key) => {
          const isForbidden = key === '__proto__' || key === 'constructor' || key === 'prototype';
          expect(isForbiddenProtoKey(key)).toBe(isForbidden);
          const payload = JSON.parse(`{${JSON.stringify(key)}:${JSON.stringify(safeVal)}}`) as unknown;
          expect(hasForbiddenProtoKeyDeep(payload)).toBe(isForbidden);
        }
      ),
      { seed: 42, numRuns: 200 }
    );
  });
});

describe('getCachedDecoder and setBoundedLru', () => {
  it('enforces LRU refresh, eviction at capacity, and max <= 0 no-op', () => {
    const cache = new Map<string, number>();
    setBoundedLru(cache, 'a', 1, 0);
    setBoundedLru(cache, 'a', 1, -5);
    expect(cache.size).toBe(0);

    setBoundedLru(cache, 'a', 1, 2);
    setBoundedLru(cache, 'b', 2, 2);
    setBoundedLru(cache, 'a', 10, 2);
    setBoundedLru(cache, 'c', 3, 2);
    expect([...cache.entries()]).toEqual([
      ['a', 10],
      ['c', 3],
    ]);
  });

  it('reuses cached TextDecoder instances and decodes UTF-8 accurately', () => {
    const d1 = getCachedDecoder('utf-8');
    const d2 = getCachedDecoder('utf8');
    expect(d1).toBe(d2);
    expect(d1.decode(new TextEncoder().encode('nextrush-✓'))).toBe('nextrush-✓');

    const latin1 = getCachedDecoder('latin1');
    expect(latin1).toBe(getCachedDecoder('latin1'));
    expect(latin1.decode(new Uint8Array([0x68, 0x69]))).toBe('hi');
  });
});

describe('assertHeaderSafe', () => {
  it('accepts HTAB, printable ASCII, and obs-text while rejecting CTL, CRLF, C1, and invalid names', () => {
    expect(() => assertHeaderSafe('X-Custom-Header', 'ok\tvalue')).not.toThrow();
    expect(() => assertHeaderSafe('X-Obs-Text', 'caf\u00e9')).not.toThrow();
    expect(() => assertHeaderSafe('Content-Length', 42)).not.toThrow();
    expect(() => assertHeaderSafe('Set-Cookie', ['a=1', 'b=2'])).not.toThrow();

    expect(() => assertHeaderSafe('X-Bad', 'line1\r\nInjected: 1')).toThrow();
    expect(() => assertHeaderSafe('X-Bad', 'null\x00byte')).toThrow();
    expect(() => assertHeaderSafe('X-Bad', 'del\x7fchar')).toThrow();
    expect(() => assertHeaderSafe('X-Bad', 'c1\x80char')).toThrow();
    expect(() => assertHeaderSafe('X-Bad', 'c1\x9fchar')).toThrow();
    expect(() => assertHeaderSafe('X-Bad', ' leading')).toThrow();
    expect(() => assertHeaderSafe('Bad Header', 'ok')).toThrow();
    expect(() => assertHeaderSafe('', 'ok')).toThrow();

    const custom = new Error('custom-header-err');
    expect(() => assertHeaderSafe('X-Bad', 'bad\nval', () => custom)).toThrow(custom);
  });
});

describe('IP and CIDR canonical helpers', () => {
  it('validates IPv4/IPv6/CIDR prefix bounds and rejects leading zeroes and zone IDs', () => {
    expect(isValidCidrOrIp('127.0.0.1')).toBe(true);
    expect(isValidCidrOrIp('10.0.0.0/8')).toBe(true);
    expect(isValidCidrOrIp('::1/128')).toBe(true);
    expect(isValidCidrOrIp('2001:db8::/32')).toBe(true);
    expect(isValidCidrOrIp('10.0.0.0/08')).toBe(false);
    expect(isValidCidrOrIp('10.0.0.0/33')).toBe(false);
    expect(isValidCidrOrIp('::1/129')).toBe(false);
    expect(isValidCidrOrIp('fe80::1%eth0')).toBe(false);
    expect(isValidCidrOrIp('fe80::1%eth0/64')).toBe(false);
    expect(isValidCidrOrIp('')).toBe(false);
    expect(isValidCidrOrIp(123)).toBe(false);
  });

  it('normalizes canonical IPs including IPv4-mapped IPv6 and rejects invalid client IPs', () => {
    expect(normalizeCanonicalIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeCanonicalIp('::FFFF:192.0.2.1')).toBe('192.0.2.1');
    expect(normalizeCanonicalIp('0:0:0:0:0:ffff:7f00:1')).toBe('127.0.0.1');
    expect(normalizeCanonicalIp('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::1');
    expect(normalizeCanonicalIp('[127.0.0.1]:8080')).toBe('127.0.0.1');
    expect(normalizeCanonicalIp('fe80::1%eth0')).toBe('');
    expect(normalizeCanonicalIp('999.0.0.1')).toBe('');

    expect(isValidClientIp(' 127.0.0.1 ')).toBe('127.0.0.1');
    expect(isValidClientIp('::1')).toBe('::1');
    expect(isValidClientIp('fe80::1%eth0')).toBeUndefined();
    expect(isValidClientIp('not-an-ip')).toBeUndefined();
    expect(isValidClientIp(undefined)).toBeUndefined();
  });
});

describe('safeDecodeSegment and joinNormalizedPath', () => {
  it('decodes safe percent-encoded segments and rejects traversal, separators, and malformed sequences', () => {
    expect(safeDecodeSegment('hello%20world')).toBe('hello world');
    expect(safeDecodeSegment('plain')).toBeUndefined();
    expect(safeDecodeSegment('%2e%2e')).toBeUndefined();
    expect(safeDecodeSegment('%2e')).toBeUndefined();
    expect(safeDecodeSegment('%2f')).toBeUndefined();
    expect(safeDecodeSegment('%5c')).toBeUndefined();
    expect(safeDecodeSegment('%E0%A4%A')).toBeUndefined();
  });

  it('joins path segments without duplicate or missing slashes', () => {
    expect(joinNormalizedPath('/api/', '/users')).toBe('/api/users');
    expect(joinNormalizedPath('api', 'users/')).toBe('/api/users');
    expect(joinNormalizedPath('/', '/users')).toBe('/users');
    expect(joinNormalizedPath('/api', '/')).toBe('/api');
    expect(joinNormalizedPath('', '')).toBe('/');
  });
});

describe('scanJsonDepthAndEscape', () => {
  it('passes a 100-item flat array at maxDepth 32 and rejects a 33-level nested object', () => {
    const flatArray = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: i })));
    const flatResult = scanJsonDepthAndEscape(flatArray, 32);
    expect(flatResult.depthExceeded).toBe(false);
    expect(flatResult.maxDepthSeen).toBe(2);
    expect(flatResult.hasProtoRisk).toBe(false);

    const deepObject = `${'{"a":'.repeat(33)}1${'}'.repeat(33)}`;
    const deepResult = scanJsonDepthAndEscape(deepObject, 32);
    expect(deepResult.depthExceeded).toBe(true);
    expect(deepResult.maxDepthSeen).toBe(33);
  });

  it('ignores bracket characters inside escaped strings and flags escaped proto keys', () => {
    const trickyString = '{"text":"{\\"a\\":[[["}';
    expect(scanJsonDepthAndEscape(trickyString, 1)).toEqual({
      depthExceeded: false,
      maxDepthSeen: 1,
      hasProtoRisk: false,
    });

    const escapedProto = '{"\\u005f\\u005fproto__":{"admin":true}}';
    expect(scanJsonDepthAndEscape(escapedProto, 32).hasProtoRisk).toBe(true);

    const benignComparison = '{"expr":"5 > 3"}';
    expect(scanJsonDepthAndEscape(benignComparison, 32)).toEqual({
      depthExceeded: false,
      maxDepthSeen: 1,
      hasProtoRisk: false,
    });
  });

  it('matches the independent reference JSON depth and proto-risk oracle via seeded fast-check', async () => {
    const tokenArb = fc.oneof(
      fc.constant('{'),
      fc.constant('}'),
      fc.constant('['),
      fc.constant(']'),
      fc.constant('":"'),
      fc.constant('","'),
      fc.constant('"{\\"a\\":[[["'),
      fc.constant('"\\u005f\\u005fproto__"'),
      fc.constant('"__proto__"'),
      fc.constant('"constructor"'),
      fc.constant('"prototype"'),
      fc.constant('"5 > 3"'),
      fc.constant('"\\u0020"'),
      fc.string()
    );
    await fc.assert(
      fc.property(
        fc.array(tokenArb, { maxLength: 30 }),
        fc.integer({ min: 1, max: 12 }),
        (parts, maxDepth) => {
          const input = parts.join('');
          const expected = referenceScanJson(input, maxDepth);
          const actual = scanJsonDepthAndEscape(input, maxDepth);
          expect(actual.depthExceeded).toBe(expected.depthExceeded);
          expect(actual.hasProtoRisk).toBe(expected.hasProtoRisk);
          if (!expected.depthExceeded) {
            expect(actual.maxDepthSeen).toBe(expected.maxDepthSeen);
          }
        }
      ),
      { seed: 1337, numRuns: 300 }
    );
  });
});
