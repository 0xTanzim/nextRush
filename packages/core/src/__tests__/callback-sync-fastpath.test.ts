import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { RESOLVED_PROMISE } from '@nextrush/types';

describe('Application.callback() synchronous resolution fast path', () => {
  it('returns RESOLVED_PROMISE directly when the dispatch settles synchronously', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.status = 200;
    });
    await app.ready();

    const cb = app.callback();
    const ctx = {
      status: 200,
      responded: false,
      headers: {},
      state: {},
      params: {},
    } as never;

    const res = cb(ctx);
    expect(res).toBe(RESOLVED_PROMISE);
  });
});
