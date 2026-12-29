import { describe, expect, it } from 'vitest';
import { WebBodySource } from '../web-body-transport';

const JSON_TYPE = 'application/json';

function sourceFor(
  body: string | undefined,
  options: {
    contentLength?: string | number;
    contentType?: string;
    encoding?: 'utf-8' | 'latin1';
  } = {}
): WebBodySource {
  const headers: Record<string, string> = { 'content-type': options.contentType ?? JSON_TYPE };
  if (options.contentLength !== undefined) {
    headers['content-length'] = String(options.contentLength);
  }
  const init: RequestInit = { method: 'POST', headers };
  if (body !== undefined) init.body = body;
  return new WebBodySource(new Request('http://localhost/echo', init), {
    ...(options.encoding === undefined ? {} : { encoding: options.encoding }),
  });
}

describe('WebBodySource.readTextIfProvenWithin', () => {
  it('returns the decoded body when Content-Length proves it fits', async () => {
    const source = sourceFor('{"hello":"world"}', { contentLength: 17 });

    await expect(source.readTextIfProvenWithin(1024)).resolves.toBe('{"hello":"world"}');
    expect(source.consumed).toBe(true);
  });

  it('leaves the byte read intact after a text read', async () => {
    const body = '{"a":"é"}';
    const expected = new TextEncoder().encode(body);
    const source = sourceFor(body, { contentLength: expected.byteLength });

    await source.readTextIfProvenWithin(1024);
    const bytes = await source.buffer(1024);

    expect(bytes).toEqual(expected);
    await expect(source.buffer(1024)).resolves.toBe(bytes);
  });

  it('repeats the same string for a later text read', async () => {
    const source = sourceFor('{"a":1}', { contentLength: 7 });

    const first = await source.readTextIfProvenWithin(1024);
    await expect(source.text()).resolves.toBe(first);
  });

  it('declines without consuming when Content-Length is absent', async () => {
    const source = sourceFor('{"a":1}');

    await expect(source.readTextIfProvenWithin(1024)).resolves.toBeUndefined();

    expect(source.consumed).toBe(false);
    await expect(source.buffer(1024)).resolves.toEqual(new TextEncoder().encode('{"a":1}'));
  });

  it('declines without consuming when Content-Length exceeds the limit', async () => {
    const source = sourceFor('{"a":1}', { contentLength: 7 });

    await expect(source.readTextIfProvenWithin(4)).resolves.toBeUndefined();

    expect(source.consumed).toBe(false);
  });

  it('declines when the source is configured for a non-UTF-8 encoding', async () => {
    const source = sourceFor('{"a":1}', { contentLength: 7, encoding: 'latin1' });

    await expect(source.readTextIfProvenWithin(1024)).resolves.toBeUndefined();
    expect(source.consumed).toBe(false);
  });

  it('rejects a body whose encoded size exceeds the limit despite an allowed length', async () => {
    const body = 'é'.repeat(10);
    const source = sourceFor(body, { contentLength: 10 });

    await expect(source.readTextIfProvenWithin(10)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      limit: 10,
      received: 20,
    });
    expect(source.consumed).toBe(true);
    await expect(source.buffer(10)).rejects.toMatchObject({ name: 'BodyConsumedError' });
  });

  it('accepts a one-megabyte body at the default limit', async () => {
    const body = JSON.stringify({ v: 'x'.repeat(1024 * 1024 - 8) });
    const source = sourceFor(body, { contentLength: body.length });

    await expect(source.readTextIfProvenWithin(1024 * 1024)).resolves.toBe(body);
  });

  it('rejects a read after the body was already consumed', async () => {
    const source = sourceFor('{"a":1}', { contentLength: 7 });
    await source.buffer(1024);

    await expect(source.readTextIfProvenWithin(1024)).rejects.toMatchObject({
      name: 'BodyConsumedError',
    });
  });

  it('readTextMappedWithin parses valid text in one hop and enforces UTF-8 byte limits', async () => {
    const okSource = sourceFor('{"k":42}', { contentLength: 8 });
    await expect(
      okSource.readTextMappedWithin(1024, (text) => JSON.parse(text) as { k: number })
    ).resolves.toEqual({ k: 42 });
    await expect(okSource.text()).resolves.toBe('{"k":42}');

    const overSource = sourceFor('é'.repeat(8), { contentLength: 8 });
    await expect(overSource.readTextMappedWithin(8, (t) => t)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      limit: 8,
      received: 16,
    });

    const chunked = sourceFor('{"chunked":true}');
    await expect(chunked.readTextMappedWithin(1024, (t) => t)).resolves.toBeUndefined();
    expect(chunked.consumed).toBe(false);

    await expect(
      chunked.readTextMappedWithin(
        1024,
        (t) => t,
        () => {
          throw new Error('mapped read err');
        },
        async () => 'fallback'
      )
    ).resolves.toBe('fallback');

    const handlerErr = new Error('downstream auth failure');
    const errSource = sourceFor('{"a":1}', { contentLength: 7 });
    await expect(
      errSource.readTextMappedWithin(
        1024,
        () => {
          throw handlerErr;
        },
        () => {
          throw new Error('should NOT intercept transform error');
        }
      )
    ).rejects.toBe(handlerErr);
  });

  it('bounds chunked text reads before decoding and cancels an oversized stream', async () => {
    let cancelled = false;
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      body: new ReadableStream<Uint8Array>({
        pull(controller) { controller.enqueue(new Uint8Array(9)); },
        cancel() { cancelled = true; },
      }),
      duplex: 'half',
    } as RequestInit);
    const source = new WebBodySource(request, { limit: 8 });
    await expect(source.readTextMappedWithin(8, (text) => text)).resolves.toBeUndefined();
    expect(source.consumed).toBe(false);
    await expect(source.text()).rejects.toMatchObject({
      name: 'BodyTooLargeError', limit: 8, received: 9,
    });
    expect(cancelled).toBe(true);
  });

  it('cancels an oversized streaming body even when Content-Length is spoofed small', async () => {
    let cancelled = false;
    let pulls = 0;
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      headers: {
        'content-type': JSON_TYPE,
        'content-length': '4',
      },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          controller.enqueue(new Uint8Array(6));
        },
        cancel() {
          cancelled = true;
        },
      }),
      duplex: 'half',
    } as RequestInit);
    const source = new WebBodySource(request, { limit: 8 });
    await expect(source.readTextMappedWithin(8, (text) => text)).rejects.toMatchObject({
      name: 'BodyTooLargeError',
      limit: 8,
      received: 12,
    });
    expect(cancelled).toBe(true);
    expect(pulls).toBe(2);
  });
});
