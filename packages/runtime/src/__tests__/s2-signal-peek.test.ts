import { describe, expect, it, vi } from 'vitest';
import { WebContextBase, type WebStreamRunners } from '../web-context-base';

const DUMMY_STREAMS: WebStreamRunners = {
  runTextStream: async () => undefined,
  runSSEStream: async () => undefined,
  runNDJSONStream: async () => undefined,
};

class TestWebContext extends WebContextBase {
  constructor(req: Request) {
    super(req, '127.0.0.1', 'node', DUMMY_STREAMS);
  }

  hasColdAbort(): boolean {
    return (this as unknown as { _cold?: unknown[] })._cold?.[9] !== undefined;
  }
}

const RAW_ABORTED_KEY = Symbol.for('nr.rawAborted');
const RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal');
const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

describe('WebContextBase non-allocating disconnect peek & _ingressMs guard', () => {
  it('reads aborted state via isAbortedWithoutAlloc() and nr.rawAborted without allocating AbortController', () => {
    const ac = new AbortController();
    const req = new Request('http://localhost/test', { signal: ac.signal });
    const ctx = new TestWebContext(req);
    const anySpy = vi.spyOn(AbortSignal, 'any');

    expect(ctx.isAbortedWithoutAlloc()).toBe(false);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(false);
    expect(ctx.hasColdAbort()).toBe(false);
    expect(anySpy).not.toHaveBeenCalled();

    ac.abort(new Error('client gone'));
    expect(ctx.isAbortedWithoutAlloc()).toBe(true);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(true);
    expect(ctx.hasColdAbort()).toBe(false);
    expect(anySpy).not.toHaveBeenCalled();

    anySpy.mockRestore();
  });

  it('returns raw request signal via nr.rawSignal without allocating AbortController when _cold[9] is unset', () => {
    const ac = new AbortController();
    const req = new Request('http://localhost/test', { signal: ac.signal });
    const ctx = new TestWebContext(req);
    const anySpy = vi.spyOn(AbortSignal, 'any');

    const rawSignal = (ctx as unknown as Record<symbol, AbortSignal | undefined>)[RAW_SIGNAL_KEY];
    expect(rawSignal).toBe(req.signal);
    expect(ctx.hasColdAbort()).toBe(false);
    expect(anySpy).not.toHaveBeenCalled();

    const combined = ctx.signal;
    expect(ctx.hasColdAbort()).toBe(true);
    expect((ctx as unknown as Record<symbol, AbortSignal | undefined>)[RAW_SIGNAL_KEY]).toBe(combined);

    ctx.triggerTimeout(new Error('timed out'));
    expect(ctx.isAbortedWithoutAlloc()).toBe(true);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(true);

    anySpy.mockRestore();
  });

  it('never leaks -1 sentinel from nr.ingressMs when unset', () => {
    const req = new Request('http://localhost/test');
    const ctx = new TestWebContext(req);

    expect((ctx as unknown as Record<symbol, number | undefined>)[INGRESS_TIME_KEY]).toBeUndefined();

    (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = 1234.5;
    expect((ctx as unknown as Record<symbol, number | undefined>)[INGRESS_TIME_KEY]).toBe(1234.5);

    (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = 0;
    expect((ctx as unknown as Record<symbol, number | undefined>)[INGRESS_TIME_KEY]).toBe(0);
  });
});
