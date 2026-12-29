import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { BodyTooLargeError } from '@nextrush/runtime/core';
import { markSkipOnBodyless, StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';
import * as bodySourceMod from '../body-source';

function createSecurityHeadersStub(): Middleware {
  const mw: Middleware = (ctx, next) => {
    ctx.set('x-content-type-options', 'nosniff');
    return next();
  };
  return tagStageEffects(mw, StageEffects.HARDENS_HTTP);
}

function createBodyLimitParserStub(limit: number): Middleware {
  const mw: Middleware = async (ctx, next) => {
    try {
      const buf = await ctx.bodySource.buffer(limit);
      const text = new TextDecoder().decode(buf);
      ctx.body = text.length > 0 ? JSON.parse(text) : undefined;
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        ctx.status = 413;
        ctx.json({ code: 'PAYLOAD_TOO_LARGE', status: 413, message: 'Payload Too Large' });
        return;
      }
      throw err;
    }
    return next();
  };
  return markSkipOnBodyless(tagStageEffects(mw, StageEffects.READS_BODY));
}

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  if (activeServer !== undefined) {
    await activeServer.close();
    activeServer = undefined;
  }
});

describe('Node directStaticPost fast path and runtime boundary', () => {
  it('exposes directStaticPost on CompiledApp alongside directStaticGet and honors security headers, 413 body limit, and 50ms timeout', async () => {
    const router = createRouter();
    router.get('/ping', (ctx) => ctx.json({ ok: true }));
    router.post('/items', (ctx) => ctx.json({ item: ctx.body }));
    router.post('/slow', async (ctx) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      ctx.json({ late: true });
    });

    const app = createApp({ router });
    app.use(createSecurityHeadersStub());
    app.use(createBodyLimitParserStub(1024));
    await app.ready();

    const compiled = app.compile() as unknown as {
      directStaticPost?: {
        maxLen: number;
        lenMask: number;
        slots: ReadonlyMap<string, unknown>;
      };
    };
    expect(compiled.directStaticPost).toBeDefined();
    expect(compiled.directStaticPost?.slots.has('/items')).toBe(true);
    expect(compiled.directStaticPost?.slots.has('/slow')).toBe(true);

    activeServer = await serve(app, { port: 0, host: '127.0.0.1', timeout: 50 });
    const base = `http://127.0.0.1:${String(activeServer.port)}`;

    const pingRes = await fetch(`${base}/ping`);
    expect(pingRes.status).toBe(200);
    expect(pingRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await pingRes.json()).toEqual({ ok: true });

    const validPost = await fetch(`${base}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'bolt' }),
    });
    expect(validPost.status).toBe(200);
    expect(validPost.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await validPost.json()).toEqual({ item: { name: 'bolt' } });

    const overPost = await fetch(`${base}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(4096) }),
    });
    expect(overPost.status).toBe(413);
    expect(overPost.headers.get('x-content-type-options')).toBe('nosniff');

    const slowPost = await fetch(`${base}/slow`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slow: true }),
    });
    expect(slowPost.status).toBe(504);
  });

  it('keeps NodeBodyTransport aligned with NodeBodySource and avoids importing /runtime/web or @nextrush/stream', () => {
    const mod = bodySourceMod as unknown as {
      NodeBodyTransport?: unknown;
      NodeBodySource: unknown;
    };
    expect(mod.NodeBodyTransport).toBe(mod.NodeBodySource);

    const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
    const adapterSrc = readFileSync(join(srcDir, 'adapter.ts'), 'utf8');
    const contextSrc = readFileSync(join(srcDir, 'context.ts'), 'utf8');
    const bodySrc = readFileSync(join(srcDir, 'body-source.ts'), 'utf8');

    for (const content of [adapterSrc, contextSrc, bodySrc]) {
      expect(content).not.toContain('@nextrush/runtime/web');
      expect(content).not.toContain('@nextrush/stream');
    }
    expect(adapterSrc).toContain('stream.close(8)');
  });
});
