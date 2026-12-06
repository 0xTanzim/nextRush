import { describe, expect, it } from 'vitest';
import { DenoContext } from '../context';

function makeRequest(init?: RequestInit): Request {
  return new Request('http://localhost/', init);
}

describe('HP-5-web: Deno ctx.raw lazy memoized wrapper', () => {
  it('returns the { req, res: undefined } shape', () => {
    const request = makeRequest();
    const ctx = new DenoContext(request);
    expect(ctx.raw.req).toBe(request);
    expect(ctx.raw.res).toBeUndefined();
  });

  it('is memoized — repeated reads return the same object', () => {
    const ctx = new DenoContext(makeRequest());
    expect(ctx.raw).toBe(ctx.raw);
  });
});

describe('HP-5-web: Deno ctx.signal still combines request signal + timeout', () => {
  it('aborts ctx.signal when the underlying request signal aborts', () => {
    const controller = new AbortController();
    const ctx = new DenoContext(makeRequest({ signal: controller.signal }));
    const signal = ctx.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it('aborts ctx.signal when triggerTimeout fires', () => {
    const ctx = new DenoContext(makeRequest());
    const signal = ctx.signal;
    expect(signal.aborted).toBe(false);
    ctx.triggerTimeout();
    expect(signal.aborted).toBe(true);
  });
});
