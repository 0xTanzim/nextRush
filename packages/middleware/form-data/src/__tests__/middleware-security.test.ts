import {
  SKIP_ON_BODYLESS,
  StageEffects,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { formData } from '../middleware.js';

const BOUNDARY = '----SecurityTestBoundary';
const encoder = new TextEncoder();

function multipartPayload(): Uint8Array {
  return encoder.encode(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="field"\r\n\r\nvalue\r\n--${BOUNDARY}--\r\n`
  );
}

function makeStream(data: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

function makeCtx(options: {
  method?: string;
  contentType: string;
  consumed?: boolean;
  body?: Uint8Array;
  rawReq?: unknown;
}): Context {
  const body = options.body ?? multipartPayload();
  return {
    method: options.method ?? 'POST',
    path: '/upload',
    headers: { 'content-type': options.contentType },
    state: {},
    raw: { req: options.rawReq ?? {}, res: {} },
    bodySource: {
      consumed: options.consumed ?? false,
      stream: () => makeStream(body),
      contentLength: body.length,
      contentType: options.contentType,
      text: async () => new TextDecoder().decode(body),
      buffer: async () => body,
      json: async () => ({}),
    },
  } as unknown as Context;
}

describe('formData middleware security contracts', () => {
  it('tags StageEffects.READS_BODY and marks SKIP_ON_BODYLESS', () => {
    const mw = formData();
    expect(classifyStageEffects(mw)).toBe(StageEffects.READS_BODY);
    expect((mw as unknown as Record<symbol, unknown>)[SKIP_ON_BODYLESS]).toBe(true);
    const stage = toStageIR(mw);
    expect(stage.effects).toBe(StageEffects.READS_BODY);
    expect(stage.skipOnBodyless).toBe(true);
  });

  it('rejects prefix-spoofed media types while accepting exact multipart/form-data with whitespace/casing', async () => {
    const mw = formData();

    for (const spoofed of [
      `multipart/form-data-evil; boundary=${BOUNDARY}`,
      `multipart/form-datax; boundary=${BOUNDARY}`,
      `multipart/form-data/extra; boundary=${BOUNDARY}`,
    ]) {
      const ctx = makeCtx({ contentType: spoofed });
      const next = vi.fn(async () => undefined);
      await mw(ctx, next);
      expect(next).toHaveBeenCalledOnce();
      expect((ctx.state as Record<string, unknown>).fields).toBeUndefined();
      expect((ctx.state as Record<string, unknown>).files).toBeUndefined();
    }

    const validCtx = makeCtx({ contentType: `  MULTIPART/FORM-DATA ; boundary=${BOUNDARY}` });
    const validNext = vi.fn(async () => undefined);
    await mw(validCtx, validNext);
    expect(validNext).toHaveBeenCalledOnce();
    expect((validCtx.state as Record<string, unknown>).fields).toEqual({ field: 'value' });
  });

  it('refuses to fall back to ctx.raw.req.body when bodySource is already consumed', async () => {
    const mw = formData();
    const rawStream = makeStream(multipartPayload());
    const readerSpy = vi.spyOn(rawStream, 'getReader');

    const ctx = makeCtx({
      contentType: `multipart/form-data; boundary=${BOUNDARY}`,
      consumed: true,
      rawReq: { body: rawStream },
    });
    const next = vi.fn(async () => undefined);

    await expect(mw(ctx, next)).rejects.toThrow(/Unable to read request body/i);
    expect(readerSpy).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('parses multipart bodies on DELETE and skips bodyless TRACE requests', async () => {
    const mw = formData();

    const delCtx = makeCtx({ method: 'DELETE', contentType: `multipart/form-data; boundary=${BOUNDARY}` });
    const delNext = vi.fn(async () => undefined);
    await mw(delCtx, delNext);
    expect(delNext).toHaveBeenCalledOnce();
    expect((delCtx.state as Record<string, unknown>).fields).toEqual({ field: 'value' });

    const traceCtx = makeCtx({ method: 'TRACE', contentType: `multipart/form-data; boundary=${BOUNDARY}` });
    const traceNext = vi.fn(async () => undefined);
    await mw(traceCtx, traceNext);
    expect(traceNext).toHaveBeenCalledOnce();
    expect((traceCtx.state as Record<string, unknown>).fields).toBeUndefined();
  });

  it('cancels and destroys adapted Node-like readable streams when multipart reading aborts', async () => {
    const { Readable } = await import('node:stream');
    let destroyed = false;
    let returnCalled = false;
    let pushed = false;

    const fakeReadable = new Readable({
      read() {
        if (!pushed) {
          pushed = true;
          this.push(encoder.encode(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="a"\r\n\r\n`));
        }
      },
      destroy(err, cb) {
        destroyed = true;
        cb(err);
      },
    });
    const origAsyncIterator = fakeReadable[Symbol.asyncIterator].bind(fakeReadable);
    fakeReadable[Symbol.asyncIterator] = () => {
      const inner = origAsyncIterator();
      const origReturn = inner.return?.bind(inner);
      inner.return = async (value?: PromiseLike<undefined>) => {
        returnCalled = true;
        return origReturn ? origReturn(value) : { done: true as const, value: undefined };
      };
      return inner;
    };

    const mw = formData({ limits: { maxBodySize: 16 } });
    const ctx = {
      method: 'POST',
      path: '/upload',
      headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
      state: {},
      raw: { req: {}, res: {} },
      bodySource: {
        consumed: false,
        stream: () => fakeReadable,
        contentLength: undefined,
        contentType: `multipart/form-data; boundary=${BOUNDARY}`,
      },
    } as unknown as Context;

    await expect(mw(ctx, async () => undefined)).rejects.toThrow(/size|limit|exceed/i);
    expect(returnCalled).toBe(true);
    expect(destroyed).toBe(true);
  });
});
