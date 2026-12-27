import { describe, expect, it } from 'vitest';
import { UNINITIALIZED_COOKIES } from '../capabilities';
import { WebContextBase } from '../web-context-base';
import type { WebStreamRunners } from '../web-context-base';

class TestContext extends WebContextBase {
  constructor(request: Request, streamRunners?: Partial<WebStreamRunners>) {
    super(request, '', 'bun', {
      runTextStream: streamRunners?.runTextStream ?? (async () => undefined),
      runSSEStream: streamRunners?.runSSEStream ?? (async () => undefined),
      runNDJSONStream: streamRunners?.runNDJSONStream ?? (async () => undefined),
    });
  }
}

describe('Context cookie slot wiring (WebContextBase)', () => {
  it('constructs ctx.cookies as the shared uninitialized stub', () => {
    const ctx = new TestContext(new Request('http://localhost/'));
    expect(ctx.cookies).toBe(UNINITIALIZED_COOKIES);
  });

  it('serializes the uninitialized stub to its exact empty shell', () => {
    const ctx = new TestContext(new Request('http://localhost/'));
    expect(JSON.stringify({ cookies: ctx.cookies })).toBe('{"cookies":{"signed":{}}}');
    expect(Object.keys(ctx.cookies).sort()).toEqual(['all', 'delete', 'get', 'has', 'set', 'signed']);
  });

  it('the slot is reassignable for middleware activation', () => {
    const ctx = new TestContext(new Request('http://localhost/'));
    const store = {
      get: () => 'activated',
      set: () => undefined,
      delete: () => undefined,
      all: () => ({ a: 'activated' }),
      has: () => true,
      signed: {
        get: async () => 'signed',
        set: async () => undefined,
        delete: () => undefined,
      },
    };
    (ctx as unknown as { cookies: typeof store }).cookies = store;
    expect(ctx.cookies.get('a')).toBe('activated');
    expect(ctx.cookies).toBe(store);
  });
});
