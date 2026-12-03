import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { canonicalizePath } from '../canonicalize';
import { createRouter } from '../router';

describe('Wave 4 property fuzz — mixed routes, wildcards & %XX dot smuggling', () => {
  it('never leaks dot segments through static, param, or wildcard routes', async () => {
    const router = createRouter();
    router.get('/public/info', (ctx) => ctx.json({ ok: 'static' }));
    router.get('/users/:id/profile', (ctx) => ctx.json({ id: ctx.params.id }));
    router.get('/files/*', (ctx) => ctx.json({ file: ctx.params['*'] }));

    const mw = router.routes();
    const dotSpellings = ['.', '..', '%2e', '%2E', '%2e.', '.%2e', '%2e%2e', '%2E%2E'];
    const prefixes = ['', '/public', '/users/42', '/files/docs', '/files'];
    const tails = ['', '/secret', '/etc/passwd', '/%2e/a'];

    let seed = 0x12345678;
    const nextInt = (max: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };

    for (let i = 0; i < 400; i++) {
      const pfx = prefixes[nextInt(prefixes.length)]!;
      const dot = dotSpellings[nextInt(dotSpellings.length)]!;
      const tail = tails[nextInt(tails.length)]!;
      const target = `${pfx}/${dot}${tail}`;

      expect(canonicalizePath(target, false, false).rejected).toBe(true);

      let matched = false;
      const ctx = {
        method: 'GET',
        path: target,
        originalPath: target,
        status: 200,
        params: {},
        responded: false,
        json: () => {
          matched = true;
        },
        setNext: () => {},
      } as unknown as Context;

      await mw(ctx, async () => {});
      expect(ctx.status).toBe(400);
      expect(matched).toBe(false);
    }

    // Valid encoded non-dot wildcard segments stay routable
    let fileParam: string | undefined;
    const okCtx = {
      method: 'GET',
      path: '/files/a%2Fb/report%201.pdf',
      originalPath: '/files/a%2Fb/report%201.pdf',
      status: 200,
      params: {},
      responded: false,
      json: (d: { file?: string }) => {
        fileParam = d.file;
      },
      setNext: () => {},
    } as unknown as Context;
    await mw(okCtx, async () => {});
    expect(okCtx.status).toBe(200);
    expect(fileParam).toBeDefined();
  });
});
