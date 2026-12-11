import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { serveStatic } from '../index.js';

describe('Adversarial overhaul — Static directory redirect open-redirect & Web portability (AO-13)', () => {
  it('works on Web/Edge contexts without ctx.raw.res and blocks protocol-relative // redirects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nr-static-ao13-'));
    const sub = join(root, 'docs');
    await mkdir(sub, { recursive: true });
    await writeFile(join(sub, 'index.html'), '<h1>hi</h1>', 'utf8');

    try {
      const mw = serveStatic({ root, redirect: true, fallthrough: false });

      const headers1 = new Map<string, string>();
      const webCtx = {
        method: 'GET',
        path: '/docs',
        headers: {},
        status: 200,
        body: undefined as unknown,
        get: () => undefined,
        set(k: string, v: string | string[]) {
          headers1.set(k.toLowerCase(), Array.isArray(v) ? v.join(',') : v);
          return webCtx;
        },
        raw: {},
      } as unknown as Context;

      await mw(webCtx, async () => {});
      expect(webCtx.status).toBe(301);
      expect(headers1.get('location')).toBe('/docs/');

      const headers2 = new Map<string, string>();
      const openRedirectCtx = {
        method: 'GET',
        path: '//evil.com',
        headers: {},
        status: 200,
        body: undefined as unknown,
        get: () => undefined,
        set(k: string, v: string | string[]) {
          headers2.set(k.toLowerCase(), Array.isArray(v) ? v.join(',') : v);
          return openRedirectCtx;
        },
        json(data: unknown) {
          openRedirectCtx.body = data;
        },
        raw: {},
      } as unknown as Context;

      await mkdir(join(root, 'evil.com'), { recursive: true });
      await mw(openRedirectCtx, async () => {});
      expect(openRedirectCtx.status).toBe(403);
      expect(headers2.get('location')).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
