import { describe, expect, it } from 'vitest';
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
}

const RAW_ABORTED_KEY = Symbol.for('nr.rawAborted');
const RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal');
const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

describe('WebContextBase disconnect peek & _ingressMs guard', () => {
  it('reads aborted state via isAbortedWithoutAlloc() and nr.rawAborted', () => {
    const ac = new AbortController();
    const req = new Request('http://localhost/test', { signal: ac.signal });
    const ctx = new TestWebContext(req);

    expect(ctx.isAbortedWithoutAlloc()).toBe(false);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(false);

    ac.abort(new Error('client gone'));
    expect(ctx.isAbortedWithoutAlloc()).toBe(true);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(true);
  });

  it('returns raw request signal via nr.rawSignal until the combined signal is materialized', () => {
    const ac = new AbortController();
    const req = new Request('http://localhost/test', { signal: ac.signal });
    const ctx = new TestWebContext(req);

    const rawSignal = (ctx as unknown as Record<symbol, AbortSignal | undefined>)[RAW_SIGNAL_KEY];
    expect(rawSignal).toBe(req.signal);

    const combined = ctx.signal;
    expect((ctx as unknown as Record<symbol, AbortSignal | undefined>)[RAW_SIGNAL_KEY]).toBe(combined);

    ctx.triggerTimeout(new Error('timed out'));
    expect(ctx.isAbortedWithoutAlloc()).toBe(true);
    expect((ctx as unknown as Record<symbol, boolean>)[RAW_ABORTED_KEY]).toBe(true);
  });

  it('never leaks -1 sentinel from nr.ingressMs', () => {
    const req = new Request('http://localhost/test');
    const ctx = new TestWebContext(req);
    const ingress = ctx as unknown as Record<symbol, number | undefined>;

    expect(ingress[INGRESS_TIME_KEY]).toBeUndefined();

    ingress[INGRESS_TIME_KEY] = 1234.5;
    expect(ingress[INGRESS_TIME_KEY]).toBe(1234.5);

    ingress[INGRESS_TIME_KEY] = 0;
    expect(ingress[INGRESS_TIME_KEY]).toBe(0);

    ingress[INGRESS_TIME_KEY] = -1;
    expect(ingress[INGRESS_TIME_KEY]).toBeUndefined();
  });
});
