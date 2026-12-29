import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  createHmacKeyCache,
  fromBase64,
  fromBase64Url,
  toBase64,
  toBase64Url,
} from '../encoding.js';
import { monotonicNowMs } from '../time.js';
import { createRetryableLazy, isThenable } from '../thenable.js';
import {
  isPlainMetadataContainer,
  readDataProperty,
  readDescriptorChain,
} from '../metadata.js';
import {
  collectCollapsedDuplicatePaths,
  escapeHtml,
  formatBytes,
  hasCtlChar,
  hasDotDotSegment,
  hasDotSegment,
  hasTraversalSegment,
  isNodeReadable,
  isValidUuid,
  normalizeAxExplainPath,
  parseSizeLimit,
  utf8ByteLength,
} from '../text.js';
import {
  isIpInCidr,
  isPrivateOrMetadataHost,
  isValidIpv4,
  isValidIpv6,
  parseIpv4Int,
  parseIpv6Groups,
} from '../net.js';

describe('@nextrush/http-codec encoding, time, thenable, metadata, net, and text codecs', () => {
  it('round-trips arbitrary byte arrays through base64 and base64url', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const b64 = toBase64(bytes);
        expect(b64).toMatch(/^[A-Za-z0-9+/]*=*$/);
        expect(fromBase64(b64)).toEqual(bytes);
        const url = toBase64Url(bytes);
        expect(url).not.toMatch(/[+/=]/);
        expect(fromBase64Url(url)).toEqual(bytes);
      }),
      { seed: 20261225 }
    );
  });

  it('covers fallback base64/base64url paths when native Uint8Array.toBase64 is unavailable', async () => {
    const origToB64 = (Uint8Array.prototype as { toBase64?: unknown }).toBase64;
    const origFromB64 = (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64;
    vi.resetModules();
    (Uint8Array.prototype as { toBase64?: unknown }).toBase64 = undefined;
    (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64 = undefined;
    try {
      const mod = await import('../encoding.js');
      const sample = new Uint8Array([1, 2, 3, 250, 255, 0, 42]);
      expect(mod.fromBase64Url(mod.toBase64Url(sample))).toEqual(sample);
      expect(mod.fromBase64(mod.toBase64(sample))).toEqual(sample);
      expect(mod.fromBase64('')).toEqual(new Uint8Array(0));
      expect(mod.toBase64(new Uint8Array([65]))).toBe('QQ==');
      const origBtoa = globalThis.btoa;
      vi.stubGlobal('btoa', undefined);
      try {
        expect(mod.toBase64(new Uint8Array([65, 66]))).toBe('QUI=');
        expect(mod.toBase64(new Uint8Array([65, 66, 67]))).toBe('QUJD');
      } finally {
        vi.stubGlobal('btoa', origBtoa);
      }
    } finally {
      (Uint8Array.prototype as { toBase64?: unknown }).toBase64 = origToB64;
      (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64 = origFromB64;
      vi.resetModules();
    }
  });

  it('caches imported HMAC keys, evicts oldest on capacity, and clears on failure/clear()', async () => {
    const cache = createHmacKeyCache(2, 'SHA-256');
    const k1 = await cache.getOrImport('secret-1');
    expect(cache.getOrImport('secret-1')).toBe(k1);
    await cache.getOrImport('secret-2');
    await cache.getOrImport('secret-3');
    expect(cache.getOrImport('secret-1')).not.toBe(k1);

    const failSpy = vi.spyOn(crypto.subtle, 'importKey').mockRejectedValueOnce(new Error('import boom'));
    await expect(cache.getOrImport('bad-secret')).rejects.toThrow('import boom');
    failSpy.mockRestore();

    cache.clear();
    const k2AfterClear = await cache.getOrImport('secret-2');
    expect(k2AfterClear.type).toBe('secret');
  });

  it('returns monotonic timestamps, falls back to Date.now(), and retries lazy loaders after rejection', async () => {
    expect(monotonicNowMs()).toBeGreaterThanOrEqual(0);
    const origPerf = globalThis.performance;
    vi.stubGlobal('performance', undefined);
    try {
      expect(monotonicNowMs()).toBeGreaterThan(0);
    } finally {
      vi.stubGlobal('performance', origPerf);
    }

    let attempts = 0;
    const lazy = createRetryableLazy(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('transient');
      return 'ok';
    });
    await expect(lazy()).rejects.toThrow('transient');
    expect(await lazy()).toBe('ok');
    expect(lazy()).toBe('ok');
    expect(attempts).toBe(2);
  });

  it('detects thenables safely without invoking getters more than once and surfaces throwing getters', () => {
    expect(isThenable(Promise.resolve(1))).toBe(true);
    expect(isThenable({ then: () => undefined })).toBe(true);
    const fnThenable = Object.assign(() => undefined, { then: () => undefined });
    expect(isThenable(fnThenable)).toBe(true);
    expect(isThenable(null)).toBe(false);
    expect(isThenable(undefined)).toBe(false);
    expect(isThenable(0)).toBe(false);
    expect(isThenable('')).toBe(false);
    expect(isThenable(true)).toBe(false);
    expect(isThenable({})).toBe(false);
    expect(isThenable({ then: 1 })).toBe(false);
    expect(isThenable({ then: null })).toBe(false);
    expect(isThenable(() => undefined)).toBe(false);

    let reads = 0;
    const counting = {
      get then() {
        reads += 1;
        return () => undefined;
      },
    };
    expect(isThenable(counting)).toBe(true);
    expect(reads).toBe(1);

    const hostile = {
      get then(): unknown {
        throw new Error('getter boom');
      },
    };
    expect(() => isThenable(hostile)).toThrow('getter boom');
  });

  it('reads prototype-safe descriptors and detects plain metadata containers', () => {
    let getterCalls = 0;
    const proto = { inherited: 'ok' };
    Object.defineProperty(proto, 'trap', {
      get() {
        getterCalls += 1;
        return 'boom';
      },
    });
    const child = Object.create(proto) as Record<string, unknown>;
    child.own = 42;
    expect(readDataProperty(child, 'own')).toBe(42);
    expect(readDataProperty(child, 'inherited')).toBe('ok');
    expect(readDataProperty(child, 'trap')).toBeUndefined();
    expect(getterCalls).toBe(0);

    const chain = readDescriptorChain(child, 'trap');
    expect(chain.status).toBe('found');
    if (chain.status === 'found') {
      expect(chain.isOwn).toBe(false);
      expect(typeof chain.descriptor.get).toBe('function');
    }

    let deep: object = { k: 1 };
    for (let i = 0; i < 18; i++) deep = Object.create(deep) as object;
    expect(readDescriptorChain(deep, 'k', 16).status).toBe('depth-exceeded');

    expect(isPlainMetadataContainer({})).toBe(true);
    expect(isPlainMetadataContainer([])).toBe(false);
    expect(isPlainMetadataContainer(new Date())).toBe(false);
    expect(isPlainMetadataContainer(null)).toBe(false);
  });

  it('handles text, size, byte-length, IP, CIDR, private metadata, CTL, and explain path utilities', async () => {
    expect(escapeHtml('<a & "b" \'c\' `d`>')).toBe('&lt;a &amp; &quot;b&quot; &#39;c&#39; &#96;d&#96;&gt;');
    expect(hasDotDotSegment('../secret')).toBe(true);
    expect(hasDotDotSegment('a\\..\\b')).toBe(true);
    expect(hasDotDotSegment('a..b.txt')).toBe(false);
    expect(hasTraversalSegment('/a/../b')).toBe(true);
    expect(hasTraversalSegment('/a/%2e%2e/b')).toBe(true);
    expect(hasTraversalSegment('/a/%252e%252e/b')).toBe(true);
    expect(hasTraversalSegment('/a/safe..file.txt')).toBe(false);
    expect(hasDotSegment('/a/../b')).toBe(true);
    expect(hasDotSegment('/a/%2e%2e/b')).toBe(true);
    expect(hasDotSegment('/a/./b')).toBe(true);
    expect(hasDotSegment('/a/%2e/b')).toBe(true);
    expect(hasDotSegment('/a/..')).toBe(true);
    expect(hasDotSegment('/a/b')).toBe(false);
    expect(hasCtlChar('a\nb')).toBe(true);
    expect(hasCtlChar('ok')).toBe(false);
    expect(hasCtlChar('a\x00b')).toBe(true);
    expect(hasCtlChar('a\nb')).toBe(true);
    expect(hasCtlChar('a\x7fb')).toBe(true);
    expect(hasCtlChar('a\x80b')).toBe(true);
    expect(hasCtlChar('a\x85b')).toBe(true);
    expect(hasCtlChar('a\x9bb')).toBe(true);
    expect(hasCtlChar('a\x9fb')).toBe(true);
    expect(hasCtlChar('a\x9fb', true)).toBe(true);
    expect(hasCtlChar('a\xa0b')).toBe(false);
    expect(hasCtlChar('/café')).toBe(false);
    expect(hasCtlChar('a\tb')).toBe(true);
    expect(hasCtlChar('a\tb', true)).toBe(false);

    await fc.assert(
      fc.property(fc.string({ unit: 'binary', minLength: 0, maxLength: 32 }), (value) => {
        let expected = false;
        for (let i = 0; i < value.length; i++) {
          const c = value.charCodeAt(i);
          if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) {
            expected = true;
            break;
          }
        }
        expect(hasCtlChar(value)).toBe(expected);
      }),
      { seed: 0x4e525348, numRuns: 200 }
    );

    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('550E8400-E29B-41D4-A716-446655440000')).toBe(true);
    expect(isValidUuid('550e8400-e29b-41d4-a716-44665544000g')).toBe(false);
    expect(isValidUuid('550e8400_e29b-41d4-a716-446655440000')).toBe(false);
    expect(isValidUuid('550e8400-e29b-41d4-a716-44665544000')).toBe(false);
    const uuidOracle = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    await fc.assert(
      fc.property(fc.oneof(fc.uuid(), fc.string({ maxLength: 42 })), (candidate) => {
        expect(isValidUuid(candidate)).toBe(uuidOracle.test(candidate));
      }),
      { seed: 0x55554944, numRuns: 200 }
    );
    expect(parseSizeLimit('2kb', 10)).toBe(2048);
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(utf8ByteLength('a\u00e9\u2603\ud83d\ude00')).toBe(10);
    expect(isNodeReadable(null)).toBe(false);
    expect(normalizeAxExplainPath('https://example.com/api/v1?x=1')).toBe('/api/v1');

    expect([...collectCollapsedDuplicatePaths('/api/api/users')]).toEqual(['/api/users']);
    expect([...collectCollapsedDuplicatePaths('/v1/api/v1/api/users')]).toEqual(['/v1/api/users']);
    expect([...collectCollapsedDuplicatePaths('/users/profile')]).toEqual([]);
    expect([...collectCollapsedDuplicatePaths('/')]).toEqual([]);
    const iter = collectCollapsedDuplicatePaths('/' + Array(200).fill('a').join('/'));
    expect(iter.next().value).toBe('/' + Array(199).fill('a').join('/'));

    expect(isValidIpv4('127.0.0.1')).toBe(true);
    expect(isValidIpv4('256.0.0.1')).toBe(false);
    expect(parseIpv4Int('10.0.0.1')).toBe(0x0a000001);
    expect(parseIpv4Int('999.1.1.1')).toBeUndefined();
    expect(parseIpv4Int('01.0.0.1')).toBeUndefined();
    expect(parseIpv4Int('1.2.3')).toBeUndefined();

    expect(isValidIpv6('::1')).toBe(true);
    expect(isValidIpv6('not-v6')).toBe(false);
    expect(parseIpv6Groups('::1')?.[7]).toBe(1);
    expect(parseIpv6Groups('::')).toBeDefined();
    expect(parseIpv6Groups('2001:db8::1')).toBeDefined();
    expect(parseIpv6Groups('zzzz::1')).toBeUndefined();
    expect(parseIpv6Groups('2001::db8::1')).toBeUndefined();
    expect(parseIpv6Groups('::ffff:127.0.0.1')).toBeDefined();
    expect(parseIpv6Groups('1:2:3:4:5:6:7:8:9')).toBeUndefined();

    expect(isIpInCidr('10.1.2.3', '10.0.0.0/8')).toBe(true);
    expect(isIpInCidr('192.168.1.5', '10.0.0.0/8')).toBe(false);
    expect(isIpInCidr('::1', '::1/128')).toBe(true);
    expect(isIpInCidr('2001:db8::1', 'fe80::/10')).toBe(false);
    expect(isIpInCidr('10.0.0.1', 'invalid-cidr')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '10.0.0.0/99')).toBe(false);
    expect(isIpInCidr('::1', '::1/999')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '::1/128')).toBe(false);

    expect(isPrivateOrMetadataHost('169.254.169.254')).toBe(true);
    for (const host of [
      '[64:ff9b::a9fe:a9fe]',
      '[2002:a9fe:a9fe::1]',
      '[2001:0:4136:e378:8000:63bf:5601:5601]',
      '[fec0::1]',
      '[::ffff:a9fe:a9fe]',
      '[fc00::1]',
      '[fe80::1]',
      '[::]',
    ]) {
      expect(isPrivateOrMetadataHost(host)).toBe(true);
    }
    expect(isPrivateOrMetadataHost('[2606:4700:4700::1111]')).toBe(false);
    await fc.assert(
      fc.property(
        fc.constantFrom(
          '64:ff9b::a9fe:a9fe',
          '2002:a9fe:a9fe::1',
          '2001:0:4136:e378:8000:63bf:5601:5601'
        ),
        (ip) => {
          expect(isPrivateOrMetadataHost(`[${ip}]`)).toBe(true);
        }
      ),
      { seed: 20261225 }
    );
    expect(isPrivateOrMetadataHost('metadata.google.internal')).toBe(true);
    expect(isPrivateOrMetadataHost('metadata.google.internal.')).toBe(true);
    expect(isPrivateOrMetadataHost('metadata.goog')).toBe(true);
    expect(isPrivateOrMetadataHost('localhost')).toBe(true);
    expect(isPrivateOrMetadataHost('localhost.')).toBe(true);
    expect(isPrivateOrMetadataHost('foo.localhost.')).toBe(true);
    expect(isPrivateOrMetadataHost('localhost.', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('localhost', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('127.0.0.1', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('127.0.0.1', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:7f00:1]', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('[::ffff:7f00:1]', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:0:127.0.0.1]', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:0:127.0.0.1]', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('[::ffff:0:169.254.169.254]')).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:0:10.0.0.1]')).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:0:1.1.1.1]')).toBe(false);
    expect(isPrivateOrMetadataHost('[64:ff9b:1::7f00:1]')).toBe(true);
    expect(isPrivateOrMetadataHost('[64:ff9b:1::1.2.3.4]')).toBe(true);
    expect(isPrivateOrMetadataHost('[::127.0.0.1]')).toBe(true);
    expect(isPrivateOrMetadataHost('::1', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('::1', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('100.64.0.1')).toBe(true);
    expect(isPrivateOrMetadataHost('fc00::1')).toBe(true);
    expect(isPrivateOrMetadataHost('fe80::1')).toBe(true);
    expect(isPrivateOrMetadataHost('example.com')).toBe(false);
  });
});
