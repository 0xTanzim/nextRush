import { describe, expect, it } from 'vitest';
import { createProfileHandler, createProfiler } from '../index';

describe('M4 Adversarial: Profiler Unsupported Cooldown & Edge Safety', () => {
  it('does not poison cooldown window with 429 when capture() returns supported:false (501)', async () => {
    const profiler = createProfiler({
      runtime: 'edge',
      cooldownMs: 60_000,
    });
    const handler = createProfileHandler(profiler, {
      allowInProduction: true,
      cooldownMs: 60_000,
    });

    const makeCtx = () => {
      let status = 200;
      let body: unknown;
      return {
        query: {},
        headers: {},
        set: () => {},
        get status() {
          return status;
        },
        set status(v: number) {
          status = v;
        },
        json: (data: unknown, s?: number) => {
          if (s !== undefined) status = s;
          body = data;
        },
        send: (data: unknown, s?: number) => {
          if (s !== undefined) status = s;
          body = data;
        },
        get result() {
          return { status, body };
        },
      };
    };

    const c1 = makeCtx();
    await handler(c1 as never);
    expect(c1.result.status).toBe(501);

    const c2 = makeCtx();
    await handler(c2 as never);
    expect(c2.result.status).toBe(501);
  });
});
