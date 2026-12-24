import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  createHmacKeyCache,
  fromBase64Url,
  toBase64,
  toBase64Url,
} from '../encoding.js';
import {
  formatStandardIssuePath,
  formatStandardIssues,
  runStandardSchemaSyncOrAsync,
} from '../schema.js';
import { monotonicNowMs } from '../time.js';
import {
  formatBytes,
  escapeHtml,
  hasControlChar,
  hasCtlChar,
  hasDotSegment,
  isNodeReadable,
  isValidUuid,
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

describe('@nextrush/shared encoding, schema, time, net, and text helpers', () => {
  it('round-trips arbitrary byte arrays through base64 and base64url', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const b64 = toBase64(bytes);
        expect(b64).toMatch(/^[A-Za-z0-9+/]*=*$/);
        const url = toBase64Url(bytes);
        expect(url).not.toMatch(/[+/=]/);
        expect(fromBase64Url(url)).toEqual(bytes);
      })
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

  it('formats standard schema issue paths and runs sync/async validation', async () => {
    expect(formatStandardIssuePath(undefined)).toBe('');
    expect(formatStandardIssuePath([], 'body')).toBe('body');
    expect(formatStandardIssuePath(['user', 0, { key: 'email' }], 'req')).toBe('req.user[0].email');
    expect(formatStandardIssuePath([{ key: 'name' }])).toBe('name');

    expect(
      formatStandardIssues([
        { message: 'required', path: ['name'] },
        { message: 'invalid', path: [1, 'id'] },
      ])
    ).toEqual([
      { path: 'name', message: 'required' },
      { path: '[1].id', message: 'invalid' },
    ]);

    const syncOk = runStandardSchemaSyncOrAsync(
      { '~standard': { version: 1, vendor: 'test', validate: (v) => ({ value: Number(v) }) } },
      '42',
      (v) => ({ ok: v }),
      () => ({ err: true })
    );
    expect(syncOk).toEqual({ ok: 42 });

    const syncFail = runStandardSchemaSyncOrAsync(
      { '~standard': { version: 1, vendor: 'test', validate: () => ({ issues: [{ message: 'bad' }] }) } },
      'x',
      () => ({ ok: true }),
      (issues) => ({ count: issues.length })
    );
    expect(syncFail).toEqual({ count: 1 });

    const asyncOk = await runStandardSchemaSyncOrAsync(
      { '~standard': { version: 1, vendor: 'test', validate: async (v) => ({ value: String(v) }) } },
      7,
      (v) => ({ ok: v }),
      () => ({ err: true })
    );
    expect(asyncOk).toEqual({ ok: '7' });

    const asyncFail = await runStandardSchemaSyncOrAsync(
      { '~standard': { version: 1, vendor: 'test', validate: async () => ({ issues: [{ message: 'async bad' }] }) } },
      7,
      () => ({ ok: true }),
      (issues) => ({ err: issues[0]?.message })
    );
    expect(asyncFail).toEqual({ err: 'async bad' });
  });

  it('reads monotonicNowMs and falls back to Date.now() when performance is unavailable', () => {
    expect(monotonicNowMs()).toBeGreaterThanOrEqual(0);
    const origPerf = globalThis.performance;
    vi.stubGlobal('performance', undefined);
    try {
      expect(monotonicNowMs()).toBeGreaterThan(0);
    } finally {
      vi.stubGlobal('performance', origPerf);
    }
  });

  it('covers text size limits, byte formatting, control chars, dot segments, UUID, and proto keys', () => {
    expect(parseSizeLimit(128, 0)).toBe(128);
    expect(parseSizeLimit('2kb', 0)).toBe(2048);
    expect(parseSizeLimit('1mb', 0)).toBe(1024 * 1024);
    expect(parseSizeLimit('1gb', 0)).toBe(1024 * 1024 * 1024);
    expect(() => parseSizeLimit(-1, 0)).toThrow();
    expect(() => parseSizeLimit('not-a-size', 0)).toThrow();

    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.00 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.00 GB');

    expect(hasControlChar('ok')).toBe(false);
    expect(hasControlChar('bad\x00')).toBe(true);
    expect(hasCtlChar('a\tb', true)).toBe(false);
    expect(hasCtlChar('a\tb', false)).toBe(true);
    expect(hasCtlChar('a\x7fb', true)).toBe(true);

    expect(hasDotSegment('/a/../b')).toBe(true);
    expect(hasDotSegment('/a/%2e%2e/b')).toBe(true);
    expect(hasDotSegment('/a/b/c')).toBe(false);

    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);

    expect(utf8ByteLength('hello')).toBe(5);
    expect(utf8ByteLength('বাংলা')).toBe(15);
    expect(isNodeReadable({ pipe: () => {}, [Symbol.asyncIterator]: () => ({}) })).toBe(true);
    expect(isNodeReadable({ pipe: () => {} })).toBe(false);
  });

  it('covers IPv4, IPv6, CIDR, and private/metadata host detection', async () => {
    expect(parseIpv4Int('192.168.1.1')).toBeDefined();
    expect(parseIpv4Int('999.1.1.1')).toBeUndefined();
    expect(isValidIpv4('127.0.0.1')).toBe(true);
    expect(isValidIpv4('256.0.0.1')).toBe(false);

    expect(parseIpv6Groups('::1')).toBeDefined();
    expect(parseIpv6Groups('2001:db8::1')).toBeDefined();
    expect(parseIpv6Groups('zzzz::1')).toBeUndefined();
    expect(isValidIpv6('::1')).toBe(true);
    expect(isValidIpv6('not-v6')).toBe(false);

    expect(isIpInCidr('10.0.0.5', '10.0.0.0/8')).toBe(true);
    expect(isIpInCidr('192.168.1.5', '10.0.0.0/8')).toBe(false);
    expect(isIpInCidr('::1', '::1/128')).toBe(true);
    expect(isIpInCidr('2001:db8::1', 'fe80::/10')).toBe(false);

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
    ]) expect(isPrivateOrMetadataHost(host)).toBe(true);
    expect(isPrivateOrMetadataHost('[2606:4700:4700::1111]')).toBe(false);
    await fc.assert(fc.property(fc.constantFrom('64:ff9b::a9fe:a9fe','2002:a9fe:a9fe::1','2001:0:4136:e378:8000:63bf:5601:5601'), ip => {
      expect(isPrivateOrMetadataHost(`[${ip}]`)).toBe(true);
    }));
    expect(isPrivateOrMetadataHost('metadata.google.internal')).toBe(true);
    expect(isPrivateOrMetadataHost('127.0.0.1', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('127.0.0.1', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:a9fe:a9fe]')).toBe(true);
    expect(isPrivateOrMetadataHost('[::ffff:7f00:1]', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('[::ffff:7f00:1]', { allowLoopback: false })).toBe(true);
    expect(isPrivateOrMetadataHost('100.64.0.1')).toBe(true);
    expect(isPrivateOrMetadataHost('fc00::1')).toBe(true);
    expect(isPrivateOrMetadataHost('fe80::1')).toBe(true);
    expect(isPrivateOrMetadataHost('example.com')).toBe(false);
    expect(isIpInCidr('10.0.0.1', 'invalid-cidr')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '10.0.0.0/99')).toBe(false);
    expect(isIpInCidr('::1', '::1/999')).toBe(false);
    expect(isIpInCidr('10.0.0.1', '::1/128')).toBe(false);
    expect(escapeHtml(`<script attr="1" s='2'>a & b</script>`)).toBe(
      '&lt;script attr=&quot;1&quot; s=&#39;2&#39;&gt;a &amp; b&lt;/script&gt;'
    );
    expect(parseSizeLimit('512B', 0)).toBe(512);
    expect(parseSizeLimit('1.5kb', 0)).toBe(1536);
    expect(parseSizeLimit('2MB', 0)).toBe(2 * 1024 * 1024);
    expect(parseSizeLimit('1GB', 0)).toBe(1024 * 1024 * 1024);
    expect(() => parseSizeLimit('', 0)).toThrow();
    expect(() => parseSizeLimit(Number.NaN, 0)).toThrow();
    expect(() => parseSizeLimit(Number.POSITIVE_INFINITY, 0)).toThrow();
    expect(formatBytes(0)).toBe('0 B');
    expect(parseIpv4Int('01.0.0.1')).toBeUndefined();
    expect(parseIpv4Int('1.2.3')).toBeUndefined();
    expect(parseIpv6Groups('::')).toBeDefined();
    expect(parseIpv6Groups('2001::db8::1')).toBeUndefined();
    expect(parseIpv6Groups('::ffff:127.0.0.1')).toBeDefined();
    expect(parseIpv6Groups('1:2:3:4:5:6:7:8:9')).toBeUndefined();
    expect(isPrivateOrMetadataHost('localhost')).toBe(true);
    expect(isPrivateOrMetadataHost('localhost.')).toBe(true);
    expect(isPrivateOrMetadataHost('foo.localhost.')).toBe(true);
    expect(isPrivateOrMetadataHost('localhost.', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('localhost', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('metadata.goog')).toBe(true);
    expect(isPrivateOrMetadataHost('metadata.google.internal.')).toBe(true);
    expect(isPrivateOrMetadataHost('[64:ff9b:1::7f00:1]')).toBe(true);
    expect(isPrivateOrMetadataHost('[64:ff9b:1::1.2.3.4]')).toBe(true);
    expect(isPrivateOrMetadataHost('[::127.0.0.1]')).toBe(true);
    expect(isPrivateOrMetadataHost('::1', { allowLoopback: true })).toBe(false);
    expect(isPrivateOrMetadataHost('::1', { allowLoopback: false })).toBe(true);
    expect(hasDotSegment('/a/./b')).toBe(true);
    expect(hasDotSegment('/a/%2e/b')).toBe(true);
    expect(hasDotSegment('/a/..')).toBe(true);
  });

  it('covers http method IDs, bodyless methods, and header bits', async () => {
    const { methodToId, isBodylessMethod, hdrBit } = await import('../http.js');
    const methods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE', 'QUERY', 'UNKNOWN'];
    expect(methods.map((m) => methodToId(m))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, -1]);
    expect(isBodylessMethod('GET')).toBe(true);
    expect(isBodylessMethod('HEAD')).toBe(true);
    expect(isBodylessMethod('OPTIONS')).toBe(true);
    expect(isBodylessMethod('TRACE')).toBe(true);
    expect(isBodylessMethod('POST')).toBe(false);
    expect(typeof hdrBit('content-type')).toBe('number');
  });
});
