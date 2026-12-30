import { createApp } from '@nextrush/core';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createFetchHandler } from '../adapter';
import * as edgeContextMod from '../context';
import type { EdgeContext, EdgeExecutionContext } from '../context';

describe('Edge positional (req, env, ctx), boot-only proxy validation, and zero /server', () => {
  it('accepts positional (req, env, ctx) in createFetchHandler and forwards env and waitUntil', async () => {
    interface Env {
      API_KEY: string;
    }
    const waited: Promise<unknown>[] = [];
    const execCtx: EdgeExecutionContext = {
      waitUntil: (p) => {
        waited.push(p);
      },
    };

    const app = createApp();
    app.use((ctx) => {
      const edge = ctx as unknown as EdgeContext<Env>;
      edge.waitUntil(Promise.resolve('bg-ok'));
      ctx.json({ key: edge.env?.API_KEY ?? null });
    });

    const handler = createFetchHandler(app);
    const res = await handler(
      new Request('http://localhost/test'),
      { API_KEY: 'secret-123' } as unknown as EdgeExecutionContext,
      execCtx as unknown as string
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: 'secret-123' });
    expect(await Promise.all(waited)).toEqual(['bg-ok']);
  });

  it('validates proxy config once at boot instead of on every request', async () => {
    const assertProxySpy = vi.spyOn(edgeContextMod, 'assertEdgeProxySupported');
    const badApp = createApp({ proxy: ['127.0.0.1/32'] });
    badApp.use((ctx) => ctx.json({ ok: true }));
    expect(() => createFetchHandler(badApp)).toThrow(/EDGE_PROXY_CIDR_UNSUPPORTED|not supported/i);
    expect(assertProxySpy).toHaveBeenCalledTimes(1);

    const app = createApp({ proxy: 1 });
    app.use((ctx) => ctx.json({ ok: true }));

    const handler = createFetchHandler(app);
    await handler(new Request('http://localhost/warm'));
    assertProxySpy.mockClear();

    const r1 = await handler(new Request('http://localhost/1'));
    const r2 = await handler(new Request('http://localhost/2'));
    const r3 = await handler(new Request('http://localhost/3'));

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(assertProxySpy).toHaveBeenCalledTimes(0);
    assertProxySpy.mockRestore();
  });

  it('imports zero modules from @nextrush/runtime/server or @nextrush/stream', () => {
    const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
    const adapterSrc = readFileSync(join(srcDir, 'adapter.ts'), 'utf8');
    const contextSrc = readFileSync(join(srcDir, 'context.ts'), 'utf8');
    const indexSrc = readFileSync(join(srcDir, 'index.ts'), 'utf8');

    for (const content of [adapterSrc, contextSrc, indexSrc]) {
      expect(content).not.toContain('@nextrush/runtime/server');
      expect(content).not.toContain('@nextrush/stream');
    }
  });
});
