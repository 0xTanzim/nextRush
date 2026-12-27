import { ValidationError } from '@nextrush/errors';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type { Context, Middleware, StandardSchemaV1 } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  expandInlineContractEntries,
  isInlineRouteContract,
} from '../compiler/inline-contract';
const stringSchema: StandardSchemaV1<string, string> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      return typeof value === 'string' ? { value } : { issues: [{ message: 'string expected' }] };
    },
  },
};

const transformingIdSchema = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      const rec = value as Record<string, string> | null;
      if (rec !== null && typeof rec === 'object' && typeof rec.id === 'string' && rec.id.length > 0) {
        return { value: { id: rec.id, upper: rec.id.toUpperCase() } };
      }
      return { issues: [{ message: 'id required' }] };
    },
  },
} as unknown as StandardSchemaV1<Record<string, string>, Record<string, string>>;

describe('inline contract expansion — property oracle', () => {
  const contractKeys = [
    'body',
    'query',
    'params',
    'headers',
    'response',
    'statusCode',
    'summary',
    'description',
    'tags',
    'deprecated',
    'visibility',
    'acceptQuery',
  ] as const;
  const contractValue: Record<string, unknown> = {
    body: stringSchema,
    query: stringSchema,
    params: stringSchema,
    headers: stringSchema,
    response: { 200: stringSchema },
    statusCode: 201,
    summary: 's',
    description: 'd',
    tags: ['t'],
    deprecated: true,
    visibility: 'internal',
    acceptQuery: ['q'],
  };

  it('expands arbitrary contract key subsets to exactly the mapped metadata keys', async () => {
    await fc.assert(
      fc.property(fc.subarray([...contractKeys]), (keys) => {
        const contract: Record<string, unknown> = {};
        for (const k of keys) contract[k] = contractValue[k];
        const handler: Middleware = (ctx) => {
          ctx.json({ ok: true });
        };
        expect(isInlineRouteContract(contract)).toBe(keys.length > 0);
        const out = expandInlineContractEntries(
          keys.length > 0 ? [contract as never, handler] : [handler]
        );
        if (keys.length === 0) {
          expect(out).toEqual([handler]);
          return;
        }
        const marker = out[0] as unknown as Record<symbol, Record<string, unknown>>;
        const meta = marker[ROUTE_METADATA]!;
        const expectedRequest: Record<string, unknown> = {};
        if (keys.includes('body')) expectedRequest.body = contractValue.body;
        if (keys.includes('query')) expectedRequest.query = contractValue.query;
        if (keys.includes('params')) expectedRequest.params = contractValue.params;
        if (keys.includes('headers')) expectedRequest.headers = contractValue.headers;
        if (Object.keys(expectedRequest).length > 0) {
          expect(meta.request).toEqual(expectedRequest);
        } else {
          expect(meta.request).toBeUndefined();
        }
        if (keys.includes('response')) {
          expect(meta.responses).toEqual(contractValue.response);
        }
        for (const k of ['statusCode', 'summary', 'description', 'tags', 'deprecated', 'visibility', 'acceptQuery'] as const) {
          if (keys.includes(k)) expect(meta[k]).toEqual(contractValue[k]);
        }
        expect(out[out.length - 1]).toBe(handler);
      }),
      { numRuns: 200 }
    );
  });

  it('validates fields in params→query→headers→body order with transforms for arbitrary validity combos', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          paramsOk: fc.boolean(),
          queryOk: fc.boolean(),
          headersOk: fc.boolean(),
          bodyOk: fc.boolean(),
          bodyViaReadBody: fc.boolean(),
        }),
        async ({ paramsOk, queryOk, headersOk, bodyOk, bodyViaReadBody }) => {
          const entries = expandInlineContractEntries([
            {
              params: transformingIdSchema,
              query: stringSchema,
              headers: stringSchema,
              body: transformingIdSchema,
            },
            (ctx) => ctx.json({ ok: true }),
          ]);
          const validate = entries.find((e) => typeof e === 'function')!;

          const ctx = {
            status: 200,
            responded: false,
            params: paramsOk ? { id: 'ab' } : {},
            query: queryOk ? 'ok' : 42,
            headers: headersOk ? 'ok' : 42,
            body: bodyViaReadBody ? undefined : bodyOk ? { id: 'zz' } : { nope: 1 },
            readBody: bodyViaReadBody
              ? async () => (bodyOk ? { id: 'zz' } : { nope: 1 })
              : undefined,
            jsonOut: undefined as unknown,
            json(v: unknown) {
              (this as { jsonOut: unknown }).jsonOut = v;
              (this as { responded: boolean }).responded = true;
            },
          } as unknown as Context & {
            status: number;
            responded: boolean;
            jsonOut: unknown;
            params: unknown;
            body: unknown;
          };

          let caught: unknown;
          try {
            await validate(ctx, async () => {});
          } catch (err) {
            caught = err;
          }

          const order = [
            ['params', paramsOk],
            ['query', queryOk],
            ['headers', headersOk],
            ['body', bodyOk],
          ] as const;
          const firstBad = order.find(([, ok]) => !ok)?.[0];
          if (firstBad !== undefined) {
            expect(caught).toBeInstanceOf(ValidationError);
            const validationErr = caught as ValidationError;
            expect(validationErr.status).toBe(400);
            expect(validationErr.code).toBe('VALIDATION_ERROR');
            expect(validationErr.details).toMatchObject({ target: firstBad });
          } else {
            expect(caught).toBeUndefined();
            expect(ctx.status).toBe(200);
            expect(ctx.params).toEqual({ id: 'ab', upper: 'AB' });
            expect(ctx.body).toEqual({ id: 'zz', upper: 'ZZ' });
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});
