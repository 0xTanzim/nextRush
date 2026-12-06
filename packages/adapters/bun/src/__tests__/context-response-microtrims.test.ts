import { describe, expect, it } from 'vitest';
import { BunContext } from '../context';

function makeRequest(init?: RequestInit): Request {
  return new Request('http://localhost/', init);
}

describe('HP-5-web: Bun ctx.raw lazy memoized wrapper', () => {
  it('returns the { req, res: undefined } shape', () => {
    const request = makeRequest();
    const ctx = new BunContext(request);
    expect(ctx.raw.req).toBe(request);
    expect(ctx.raw.res).toBeUndefined();
  });

  it('is memoized — repeated reads return the same object', () => {
    const ctx = new BunContext(makeRequest());
    expect(ctx.raw).toBe(ctx.raw);
  });
});

describe('HP-5-web: Bun ctx.signal still combines request signal + timeout', () => {
  it('aborts ctx.signal when the underlying request signal aborts', () => {
    const controller = new AbortController();
    const ctx = new BunContext(makeRequest({ signal: controller.signal }));
    const signal = ctx.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  it('aborts ctx.signal when triggerTimeout fires', () => {
    const ctx = new BunContext(makeRequest());
    const signal = ctx.signal;
    expect(signal.aborted).toBe(false);
    ctx.triggerTimeout();
    expect(signal.aborted).toBe(true);
  });
});
