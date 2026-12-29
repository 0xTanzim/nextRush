import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { BodyTooLargeError } from '../body-transport';
import { WebBodySource } from '../web-body-transport';
import { headersToRecord } from '../headers';

function makeChunkedRequest(
  payload: Uint8Array,
  headers: Record<string, string> = {},
  chunkSize = 4096
): { request: Request; getPulls: () => number; wasCancelled: () => boolean } {
  let offset = 0;
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      if (offset >= payload.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, payload.byteLength);
      controller.enqueue(payload.subarray(offset, end));
      offset = end;
    },
    cancel() {
      cancelled = true;
    },
  });
  const request = new Request('http://localhost/upload', {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
  } as RequestInit);
  return { request, getPulls: () => pulls, wasCancelled: () => cancelled };
}

describe('WebBodySource concurrency, cached limits, text caching, content-encoding, and fast-path guards', () => {
  it('coalesces concurrent json() calls on trusted Content-Length without BodyConsumedError', async () => {
    const bodyText = '{"ok":true,"count":42}';
    const request = new Request('http://localhost/json', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(bodyText.length),
      },
      body: bodyText,
    });
    const source = new WebBodySource(request, {}, bodyText.length);

    const [a, b] = await Promise.all([
      source.json<{ ok: boolean; count: number }>(),
      source.json<{ ok: boolean; count: number }>(),
    ]);

    expect(a).toEqual({ ok: true, count: 42 });
    expect(b).toEqual({ ok: true, count: 42 });
  });

  it('does not propagate caller 1 smaller limit error to concurrent caller 2 with a larger limit', async () => {
    const payload = new Uint8Array(2048).fill(0x61);
    const { request } = makeChunkedRequest(payload, { 'content-type': 'application/octet-stream' }, 1024);
    const source = new WebBodySource(request, { limit: 1_048_576 });

    const [smallRes, largeRes] = await Promise.allSettled([
      source.buffer(1024),
      source.buffer(1_048_576),
    ]);

    expect(smallRes.status).toBe('rejected');
    if (smallRes.status === 'rejected') {
      expect(smallRes.reason).toMatchObject({ status: 413, code: 'BODY_TOO_LARGE', limit: 1024 });
    }
    expect(largeRes.status).toBe('rejected');
    if (largeRes.status === 'rejected') {
      expect(largeRes.reason).toMatchObject({ code: 'BODY_CONSUMED' });
      expect((largeRes.reason as { limit?: number }).limit).toBeUndefined();
    }
  });

  it('enforces a stricter limit on subsequent cached buffer() calls instead of returning oversized cached bytes', async () => {
    const payload = new Uint8Array(10_240).fill(0x61);
    const { request } = makeChunkedRequest(payload, { 'content-type': 'text/plain' });
    const source = new WebBodySource(request, { limit: 1_048_576 });

    const first = await source.buffer(10_240);
    expect(first.byteLength).toBe(10_240);

    await expect(source.buffer(1024)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      status: 413,
      code: 'BODY_TOO_LARGE',
      limit: 1024,
      received: 10_240,
    });
  });

  it('coalesces concurrent buffer() calls onto one in-flight read without BodyConsumedError', async () => {
    const payload = new TextEncoder().encode('x'.repeat(10_240));
    const { request } = makeChunkedRequest(payload, { 'content-type': 'text/plain' });
    const source = new WebBodySource(request, { limit: 1_048_576 });

    const [a, b] = await Promise.all([
      source.buffer(1_048_576),
      source.buffer(1_048_576),
    ]);

    expect(a.byteLength).toBe(10_240);
    expect(b).toBe(a);
  });

  it('enforces per-caller limits when concurrent buffer() calls specify different limits', async () => {
    const payload = new TextEncoder().encode('y'.repeat(10_240));
    const { request } = makeChunkedRequest(payload, { 'content-type': 'text/plain' });
    const source = new WebBodySource(request, { limit: 1_048_576 });

    const [wide, strict] = await Promise.allSettled([
      source.buffer(1_048_576),
      source.buffer(1024),
    ]);

    expect(wide.status).toBe('fulfilled');
    if (wide.status === 'fulfilled') {
      expect(wide.value.byteLength).toBe(10_240);
    }
    expect(strict.status).toBe('rejected');
    if (strict.status === 'rejected') {
      expect(strict.reason).toBeInstanceOf(BodyTooLargeError);
      expect((strict.reason as BodyTooLargeError).status).toBe(413);
      expect((strict.reason as BodyTooLargeError).limit).toBe(1024);
      expect((strict.reason as BodyTooLargeError).received).toBe(10_240);
    }
  });

  it('caches decoded text on text() without re-decoding and enforces stricter text(limit) on cache hits', async () => {
    const raw = 'z'.repeat(10_240);
    const request = new Request('http://localhost/text', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: raw,
    });
    const source = new WebBodySource(request, { limit: 1_048_576 });
    const decodeSpy = vi.spyOn(
      source as unknown as { _decodeBytes: (buf: Uint8Array, enc: string) => string },
      '_decodeBytes'
    );

    const first = await source.text();
    const second = await source.text();

    expect(first).toBe(raw);
    expect(second).toBe(first);
    expect(decodeSpy).toHaveBeenCalledTimes(1);

    await expect(source.text(1024)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      status: 413,
      code: 'BODY_TOO_LARGE',
      limit: 1024,
      received: 10_240,
    });
  });

  it('coalesces concurrent text() calls without BodyConsumedError and decodes once', async () => {
    const raw = 'hello-concurrent-'.repeat(256);
    const payload = new TextEncoder().encode(raw);
    const { request } = makeChunkedRequest(payload, { 'content-type': 'text/plain' }, 512);
    const source = new WebBodySource(request, { limit: 1_048_576 });
    const decodeSpy = vi.spyOn(
      source as unknown as { _decodeBytes: (buf: Uint8Array, enc: string) => string },
      '_decodeBytes'
    );

    const [t1, t2] = await Promise.all([source.text(), source.text()]);

    expect(t1).toBe(raw);
    expect(t2).toBe(raw);
    expect(decodeSpy).toHaveBeenCalledTimes(1);
  });

  it('preserves raw compressed bytes on buffer() while rejecting non-identity Content-Encoding on text() and json() with 415', async () => {
    for (const encoding of ['gzip', 'br', 'deflate', 'gzip, identity']) {
      const makeEncodedReq = () =>
        new Request('http://localhost/encoded', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-encoding': encoding,
          },
          body: '{"ok":true}',
        });

      const rawBytes = await new WebBodySource(makeEncodedReq()).buffer();
      expect(new TextDecoder().decode(rawBytes)).toBe('{"ok":true}');
      await expect(new WebBodySource(makeEncodedReq()).text()).rejects.toMatchObject({
        status: 415,
        code: 'UNSUPPORTED_CONTENT_ENCODING',
      });
      await expect(new WebBodySource(makeEncodedReq()).json()).rejects.toMatchObject({
        status: 415,
        code: 'UNSUPPORTED_CONTENT_ENCODING',
      });
    }

    for (const allowed of [undefined, 'identity', ' IDENTITY ']) {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (allowed !== undefined) headers['content-encoding'] = allowed;
      const req = new Request('http://localhost/ok', {
        method: 'POST',
        headers,
        body: '{"ok":true}',
      });
      await expect(new WebBodySource(req).json()).resolves.toEqual({ ok: true });
    }
  });

  it('never calls req.text() when trustedContentLength is missing or exceeds effectiveLimit', async () => {
    const bodyText = 'a'.repeat(4096);
    const missingTrustedReq = new Request('http://localhost/untrusted', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': String(bodyText.length),
      },
      body: bodyText,
    });
    const textSpyMissing = vi.spyOn(missingTrustedReq, 'text');
    const getReaderSpyMissing = vi.spyOn(missingTrustedReq.body!, 'getReader');

    const untrustedSource = new WebBodySource(missingTrustedReq, { limit: 8192 });
    const decoded = await untrustedSource.readTextMappedWithin(8192, (t) => t);
    expect(decoded).toBe(bodyText);
    expect(textSpyMissing).not.toHaveBeenCalled();
    expect(getReaderSpyMissing).toHaveBeenCalledTimes(1);

    const oversizedTrustedReq = new Request('http://localhost/oversized', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'content-length': String(bodyText.length),
      },
      body: bodyText,
    });
    const textSpyOversized = vi.spyOn(oversizedTrustedReq, 'text');
    const oversizedSource = new WebBodySource(oversizedTrustedReq, { limit: 1024 }, bodyText.length);
    await expect(oversizedSource.text(1024)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      status: 413,
    });
    expect(textSpyOversized).not.toHaveBeenCalled();
  });

  it('property: cached buffer(secondLimit) rejects with 413 iff payload byteLength > secondLimit', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4096 }),
        fc.integer({ min: 1, max: 4096 }),
        async (payloadSize, secondLimit) => {
          const payload = new Uint8Array(payloadSize).fill(0x62);
          const req = new Request('http://localhost/prop', {
            method: 'POST',
            body: payload,
          });
          const source = new WebBodySource(req, { limit: 8192 });
          const first = await source.buffer(8192);
          expect(first.byteLength).toBe(payloadSize);

          if (payloadSize > secondLimit) {
            await expect(source.buffer(secondLimit)).rejects.toMatchObject({
              name: 'BodyTooLargeError',
              status: 413,
              limit: secondLimit,
              received: payloadSize,
            });
          } else {
            const second = await source.buffer(secondLimit);
            expect(second).toBe(first);
          }
        }
      ),
      { seed: 20261228, numRuns: 50 }
    );
  });

  it('uses global Symbol.for registry keys for lazy Bun header proxy internal slots', () => {
    const fakeBunHeaders = new Headers({ 'x-test': '1' }) as Headers & {
      toJSON: () => Record<string, string | string[]>;
    };
    fakeBunHeaders.toJSON = () => ({ 'x-test': '1' });

    const record = headersToRecord(fakeBunHeaders) as unknown as Record<PropertyKey, unknown>;
    const headersSym = Symbol.for('nextrush.proxyHeaders');
    const matSym = Symbol.for('nextrush.proxyMat');

    expect(record['x-test']).toBe('1');
    expect(record[headersSym]).toBeUndefined();
    expect(record[matSym]).toBeUndefined();
    expect(headersSym in record).toBe(false);
    expect(matSym in record).toBe(false);
    expect(Reflect.ownKeys(record)).not.toContain(headersSym);
    expect(Reflect.ownKeys(record)).not.toContain(matSym);
    expect(Reflect.defineProperty(record, headersSym, { value: 'tamper' })).toBe(false);
    expect(Reflect.defineProperty(record, matSym, { value: 'tamper' })).toBe(false);
  });
});
