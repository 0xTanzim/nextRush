import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';

import { bodyParser } from '@nextrush/body-parser';
import {
  analyzeSecurityPolicy,
  buildApplicationModel,
  canonicalJson,
  computeSemanticHash,
  doctor,
  projectStandardSchema,
} from '@nextrush/ax';
import { STAGE_EFFECTS, StageEffects } from '@nextrush/stage-meta';
import type { Middleware, StandardSchemaV1 } from '@nextrush/types';

import { createApp, errorHandler } from '../index';

function makeZodV4ProtoGetterSchema<T>(
  parse: (input: unknown) => { readonly value: T } | { readonly issues: readonly { readonly message: string }[] },
  memoize = false,
): StandardSchemaV1<unknown, T> {
  class ZodV4Like {
    get ['~standard']() {
      const std = {
        version: 1 as const,
        vendor: 'zod',
        validate: parse,
      };
      if (memoize) {
        Object.defineProperty(this, '~standard', { value: std, enumerable: false, configurable: true });
      }
      return std;
    }
  }
  return new ZodV4Like() as unknown as StandardSchemaV1<unknown, T>;
}

function makeValibotSchema<T>(
  parse: (input: unknown) => { readonly value: T } | { readonly issues: readonly { readonly message: string }[] },
): StandardSchemaV1<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'valibot',
      validate: parse,
    },
  };
}

function makeArkTypeCallableSchema<T>(
  parse: (input: unknown) => { readonly value: T } | { readonly issues: readonly { readonly message: string }[] },
): StandardSchemaV1<unknown, T> & ((input: unknown) => unknown) {
  const fn = (input: unknown) => parse(input);
  return Object.assign(fn, {
    '~standard': {
      version: 1 as const,
      vendor: 'arktype',
      validate: parse,
    },
  });
}

function makeEffectAsyncSchema<T>(
  parse: (input: unknown) => Promise<{ readonly value: T } | { readonly issues: readonly { readonly message: string }[] }>,
): StandardSchemaV1<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'effect',
      validate: parse,
    },
  };
}

const parseNameObject = (input: unknown) => {
  if (typeof input === 'object' && input !== null && typeof (input as Record<string, unknown>).name === 'string') {
    const name = ((input as Record<string, unknown>).name as string).trim();
    if (name.length > 0) return { value: { name } };
  }
  return { issues: [{ message: 'name must be a non-empty string' }] };
};

describe('schema-agnostic Standard Schema V1 real-runtime conformance (nextrush + router + bodyParser + AX)', () => {
  it('validates requests end-to-end through appFetch(app, ), compiles IR, projects metadata, and clears security checks across Zod v4 proto-getter, Valibot, callable ArkType, and async Effect schemas', async () => {
    const app = createApp();
    app.use(errorHandler({ logger: () => undefined }));
    const auth: Middleware = async (_ctx, next) => {
      await next();
    };
    (auth as unknown as Record<symbol, unknown>)[STAGE_EFFECTS] =
      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ;

    app.use(auth);
    app.use(bodyParser());

    const zodV4Body = makeZodV4ProtoGetterSchema(parseNameObject, false);
    const valibotBody = makeValibotSchema(parseNameObject);
    const arkTypeBody = makeArkTypeCallableSchema(parseNameObject);
    const effectAsyncBody = makeEffectAsyncSchema(async (input) => parseNameObject(input));

    app.post('/zod-v4', { body: zodV4Body }, (ctx) => ctx.json({ vendor: 'zod', body: ctx.body }));
    app.post('/valibot', { body: valibotBody }, (ctx) => ctx.json({ vendor: 'valibot', body: ctx.body }));
    app.post('/arktype', { body: arkTypeBody }, (ctx) => ctx.json({ vendor: 'arktype', body: ctx.body }));
    app.post('/effect', { body: effectAsyncBody }, (ctx) => ctx.json({ vendor: 'effect', body: ctx.body }));

    const routes = [
      { path: '/zod-v4', vendor: 'zod' },
      { path: '/valibot', vendor: 'valibot' },
      { path: '/arktype', vendor: 'arktype' },
      { path: '/effect', vendor: 'effect' },
    ] as const;

    for (const entry of routes) {
      const ok = await appFetch(app, 
        new Request(`http://localhost${entry.path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: '  Ada  ' }),
        }),
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ vendor: entry.vendor, body: { name: 'Ada' } });

      const bad = await appFetch(app, 
        new Request(`http://localhost${entry.path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: '' }),
        }),
      );
      expect(bad.status).toBe(400);
    }

    const compiled = app.compile();
    expect(compiled.ir.routes).toHaveLength(4);

    const model = buildApplicationModel(app);
    expect(model.routes).toHaveLength(4);

    expect(projectStandardSchema(zodV4Body)).toEqual({ $standardSchema: true, vendor: 'zod', version: 1 });
    expect(projectStandardSchema(valibotBody)).toEqual({ $standardSchema: true, vendor: 'valibot', version: 1 });
    expect(projectStandardSchema(arkTypeBody)).toEqual({ $standardSchema: true, vendor: 'arktype', version: 1 });
    expect(projectStandardSchema(effectAsyncBody)).toEqual({ $standardSchema: true, vendor: 'effect', version: 1 });
    expect(canonicalJson(arkTypeBody)).toContain('"vendor":"arktype"');
    expect(computeSemanticHash(compiled.ir)).toMatch(/^[0-9a-f]{64}$/);

    const secChecks = analyzeSecurityPolicy(compiled);
    expect(secChecks.filter((c) => c.code === 'NR_SEC_UNVALIDATED_BODY')).toEqual([]);

    const doc = doctor(app);
    expect(doc.checks.filter((c) => c.code === 'NR_SEC_UNVALIDATED_BODY')).toEqual([]);
  });

  it('rejects hostile own-getter ~standard, throwing Proxy, non-V1, and vendorless schemas without invoking own getters', () => {
    let getterCalls = 0;
    const ownGetterSchema = Object.defineProperty({}, '~standard', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return { version: 1, vendor: 'evil', validate: (v: unknown) => ({ value: v }) };
      },
    });
    expect(projectStandardSchema(ownGetterSchema)).toBeUndefined();
    expect(getterCalls).toBe(0);

    const hostileProxy = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    expect(projectStandardSchema(hostileProxy)).toBeUndefined();

    expect(
      projectStandardSchema({ '~standard': { version: 2, vendor: 'future', validate: (v: unknown) => ({ value: v }) } }),
    ).toBeUndefined();
    expect(
      projectStandardSchema({ '~standard': { version: 1, vendor: '', validate: (v: unknown) => ({ value: v }) } }),
    ).toBeUndefined();
  });
});
