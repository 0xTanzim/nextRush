import { describe, expect, it, vi } from 'vitest';
import type { VercelServerResponseLike } from '../platform-shapes';
import { writeVercelWebResponse } from '../vercel';

describe('Vercel response stream disconnect', () => {
  it('settles a backpressured write when the client closes', async () => {
    const listeners = new Map<string, (() => void)[]>();
    let ended = false;
    const res: VercelServerResponseLike & {
      off(event: string, listener: (...args: unknown[]) => void): unknown;
    } = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader() { return this; },
      write() { return false; },
      end() { ended = true; return this; },
      once(event, listener) {
        const entries = listeners.get(event) ?? [];
        entries.push(listener as () => void);
        listeners.set(event, entries);
        return this;
      },
      off(event, listener) {
        listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener));
        return this;
      },
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([1])); },
      cancel() {},
    });

    const writing = writeVercelWebResponse(res, new Response(body));
    await Promise.resolve();
    for (const listener of listeners.get('close') ?? []) listener();

    await expect(writing).resolves.toBeUndefined();
    expect(ended).toBe(false);
  });

  it('destroys a backpressured response that cannot observe drain', async () => {
    const destroy = vi.fn();
    const res = {
      statusCode: 200,
      headersSent: true,
      writableEnded: false,
      setHeader() { return this; },
      write() { return false; },
      end() { return this; },
      destroy,
    } as VercelServerResponseLike & { destroy: (error?: Error) => unknown };
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([1])); },
    });

    await expect(writeVercelWebResponse(res, new Response(body))).resolves.toBeUndefined();

    expect(destroy).toHaveBeenCalledOnce();
    expect(destroy.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });

  it('destroys a response when an upstream stream fails after headers are sent', async () => {
    const upstreamError = new Error('upstream failed');
    const destroy = vi.fn();
    const res = {
      statusCode: 200,
      headersSent: true,
      writableEnded: false,
      setHeader() { return this; },
      write() { return true; },
      end() { return this; },
      destroy,
    } as VercelServerResponseLike & { destroy: (error?: Error) => unknown };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.error(upstreamError);
      },
    });

    await expect(writeVercelWebResponse(res, new Response(body))).resolves.toBeUndefined();

    expect(destroy).toHaveBeenCalledWith(upstreamError);
  });
});
