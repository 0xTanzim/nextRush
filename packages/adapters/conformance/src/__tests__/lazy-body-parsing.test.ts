import { describe, expect, it } from 'vitest';
import { bodyParser } from '@nextrush/body-parser';
import { drivers } from '../drivers';
import { defineConformanceSuite } from '../suite';
import { json } from '../support';

const lazyDrivers = drivers.map((driver) => ({ ...driver, name: `lazy:${driver.name}` }));

describe.each(lazyDrivers)(
  'conformance: full suite with bodyParser({ lazy: true }) [$name]',
  (driver) => {
    defineConformanceSuite(driver, { bodyParser: { lazy: true } });

    it('runs deferred parsing: ctx.body is unread until readBody() resolves it', async () => {
      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser({ lazy: true }));
          app.use(async (ctx) => {
            let code: string | null = null;
            try {
              void ctx.body;
            } catch (err) {
              code = (err as { code?: string }).code ?? null;
            }
            ctx.json({ code, parsed: await ctx.readBody() });
          });
        },
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }
      );

      expect(res.status).toBe(200);
      expect(json<{ code: string | null; parsed: unknown }>(res)).toEqual({
        code: 'BODY_NOT_READ',
        parsed: { a: 1 },
      });
    });
  }
);
