import { describe, expect, it, vi } from 'vitest';
import { BODY_READER } from '@nextrush/http-codec/symbols';
import type { BodyReaderCarrier, DeferredBodyReader } from '@nextrush/types';
import { WebContextBase } from '../web-context-base';
import type { WebStreamRunners } from '../web-context-base';

class TestContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun', {
      runTextStream: async () => undefined,
      runSSEStream: async () => undefined,
      runNDJSONStream: async () => undefined,
    } satisfies WebStreamRunners);
  }
}

function makeContext(init?: RequestInit): TestContext {
  return new TestContext(new Request('http://localhost/path', init));
}

function readerOf(ctx: TestContext): DeferredBodyReader | undefined {
  return (ctx as BodyReaderCarrier)[BODY_READER];
}

function installReader(ctx: TestContext, reader: DeferredBodyReader): void {
  Object.defineProperty(ctx, BODY_READER, { value: reader, configurable: true });
}

describe('WebContextBase.readBody — no reader installed (eager parsing)', () => {
  it('resolves the body the middleware already parsed', async () => {
    const ctx = makeContext({ method: 'POST', body: 'ignored' });
    ctx.body = { id: 7 };

    await expect(ctx.readBody<{ id: number }>()).resolves.toEqual({ id: 7 });
  });

  it('resolves undefined for a request no parser claimed', async () => {
    const ctx = makeContext({ method: 'GET' });

    await expect(ctx.readBody()).resolves.toBeUndefined();
  });

  it('does not read the body source', async () => {
    const ctx = makeContext({ method: 'POST', body: 'payload' });
    ctx.body = { parsed: true };
    const text = vi.spyOn(ctx.bodySource, 'text');
    const buffer = vi.spyOn(ctx.bodySource, 'buffer');
    const json = vi.spyOn(ctx.bodySource, 'json');

    await ctx.readBody();

    expect(text).not.toHaveBeenCalled();
    expect(buffer).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it('installs nothing: no reader slot, no property-shape change', async () => {
    const ctx = makeContext({ method: 'POST', body: 'payload' });
    ctx.body = { parsed: true };
    const bodySource = ctx.bodySource;
    const before = Object.getOwnPropertyNames(ctx);
    const bodyDescriptorBefore = Object.getOwnPropertyDescriptor(ctx, 'body');

    await ctx.readBody();

    expect(readerOf(ctx)).toBeUndefined();
    expect(ctx.bodySource).toBe(bodySource);
    expect(Object.getOwnPropertyNames(ctx)).toEqual(before);
    expect(Object.getOwnPropertyDescriptor(ctx, 'body')).toEqual(bodyDescriptorBefore);
    expect(Object.getOwnPropertyDescriptor(ctx, 'body')?.value).toEqual({ parsed: true });
  });
});

describe('WebContextBase.readBody — reader installed (lazy parsing)', () => {
  it('delegates to the installed reader and resolves its value', async () => {
    const ctx = makeContext({ method: 'POST' });
    const read = vi.fn(async <T>(): Promise<T> => ({ parsed: 'lazily' }) as T);
    installReader(ctx, { read: read as <T = unknown>() => Promise<T> });

    await expect(ctx.readBody<{ parsed: string }>()).resolves.toEqual({ parsed: 'lazily' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('propagates the reader’s rejection without touching ctx.body', async () => {
    const ctx = makeContext({ method: 'POST' });
    const failure = new Error('invalid json');
    installReader(ctx, {
      read: async () => {
        throw failure;
      },
    });

    await expect(ctx.readBody()).rejects.toBe(failure);
    expect(ctx.body).toBeUndefined();
  });
});
