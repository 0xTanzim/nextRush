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

    it('runs deferred parsing: ctx.body is undefined until readBody() resolves it (monomorphic)', async () => {
      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser({ lazy: true }));
          app.use(async (ctx) => {
            const before = ctx.body === undefined;
            const parsed = await ctx.readBody();
            ctx.json({ before, parsed, after: ctx.body });
          });
        },
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }
      );

      expect(res.status).toBe(200);
      expect(json<{ before: boolean; parsed: unknown; after: unknown }>(res)).toEqual({
        before: true,
        parsed: { a: 1 },
        after: { a: 1 },
      });
    });
  }
);
