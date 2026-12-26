import { createApp } from '@nextrush/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serve } from '../adapter';

function installDenoServeStub(): { restore: () => void; calls: unknown[] } {
  const calls: unknown[] = [];
  const denoGlobal = (globalThis as { Deno?: unknown }).Deno;
  (globalThis as { Deno?: unknown }).Deno = {
    ...(denoGlobal as object),
    serve(options: unknown, _handler: unknown) {
      calls.push(options);
      return {
        addr: { hostname: '127.0.0.1', port: 0 },
        finished: new Promise<void>(() => {}),
        shutdown: async () => {},
        ref: () => {},
        unref: () => {},
      };
    },
  };
  return {
    calls,
    restore: () => {
      (globalThis as { Deno?: unknown }).Deno = denoGlobal;
    },
  };
}

let stub: { restore: () => void; calls: unknown[] } | undefined;

beforeEach(() => {
  stub = installDenoServeStub();
});

afterEach(() => {
  stub?.restore();
});

describe('deno adapter — tls option precedence (RFC-028 D5)', () => {
  it('passes the canonical tls.cert/tls.key through to Deno.serve()', async () => {
    const app = createApp();
    app.use(async (ctx) => ctx.json({ ok: true }));

    await serve(app, { port: 0, tls: { cert: 'CERT_A', key: 'KEY_A' } });

    expect(stub?.calls).toHaveLength(1);
    const options = stub?.calls[0] as { cert?: string; key?: string };
    expect(options.cert).toBe('CERT_A');
    expect(options.key).toBe('KEY_A');
  });

  it('ignores removed flat cert/key fields and requires canonical tls object', async () => {
    const app = createApp();
    app.use(async (ctx) => ctx.json({ ok: true }));

    await serve(app, {
      port: 0,
      tls: { cert: 'CERT_CANONICAL', key: 'KEY_CANONICAL' },
    });

    const options = stub?.calls[0] as { cert?: string; key?: string };
    expect(options.cert).toBe('CERT_CANONICAL');
    expect(options.key).toBe('KEY_CANONICAL');
  });
});
