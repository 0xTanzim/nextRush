import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CORRELATION_HEADER,
  CORRELATION_STATE_KEY,
  DEFAULT_HEADER,
  DEFAULT_MAX_LENGTH,
  DEFAULT_STATE_KEY,
  TRACE_HEADER,
  TRACE_STATE_KEY,
  correlationId,
  createValidator,
  defaultGenerator,
  defaultValidator,
  isSafeId,
  isValidLength,
  isValidUuid,
  permissiveValidator,
  requestId,
  traceId,
  validateId,
} from '../index';
import type { RequestIdContext, RequestIdOptions } from '../types';

const INCOMING = '550e8400-e29b-41d4-a716-446655440000';
const GENERATED = '11111111-2222-4333-8444-555555555555';
const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function mockCtx(headers: Record<string, string> = {}) {
  const req = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const resp = new Map<string, string>();
  const headerCalls: Array<{ name: string; value: string }> = [];
  let nextCalls = 0;
  const ctx: RequestIdContext & {
    _resp: Map<string, string>;
    _headerCalls: typeof headerCalls;
    _nextCalls: () => number;
  } = {
    state: {},
    get: (name: string) => req.get(name.toLowerCase()),
    set: (name: string, value: string) => {
      headerCalls.push({ name, value });
      resp.set(name.toLowerCase(), value);
    },
    next: async () => {
      nextCalls += 1;
    },
    _resp: resp,
    _headerCalls: headerCalls,
    _nextCalls: () => nextCalls,
  };
  return ctx;
}

type CapturedError = Error & Record<string, unknown> & { toJSON: () => Record<string, unknown> };

function captureError(fn: () => unknown): CapturedError {
  try {
    fn();
  } catch (error) {
    return error as CapturedError;
  }
  throw new Error('expected function to throw');
}

function expectEcho(ctx: ReturnType<typeof mockCtx>, stateKey: string, id: string, header = 'X-Request-Id') {
  expect(ctx.state).toEqual({ [stateKey]: id });
  expect(ctx._headerCalls).toEqual([{ name: header, value: id }]);
  expect(ctx._nextCalls()).toBe(1);
}

describe('@nextrush/request-id', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exports exact constants', () => {
    expect(DEFAULT_HEADER).toBe('X-Request-Id');
    expect(CORRELATION_HEADER).toBe('X-Correlation-Id');
    expect(TRACE_HEADER).toBe('X-Trace-Id');
    expect(DEFAULT_STATE_KEY).toBe('requestId');
    expect(CORRELATION_STATE_KEY).toBe('correlationId');
    expect(TRACE_STATE_KEY).toBe('traceId');
    expect(DEFAULT_MAX_LENGTH).toBe(128);
  });

  describe('defaultGenerator', () => {
    it('creates exact v4 ids of length 36, 100 distinct', () => {
      const ids = Array.from({ length: 100 }, () => defaultGenerator());
      for (const id of ids) {
        expect(id).toMatch(V4);
        expect(id.length).toBe(36);
      }
      expect(new Set(ids).size).toBe(100);
      expect(defaultGenerator()).not.toBe(defaultGenerator());
    });
  });

  describe('validation', () => {
    it.each([
      '550e8400-e29b-41d4-a716-446655440000',
      'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      '550E8400-E29B-41D4-A716-446655440000',
      '550e8400-e29b-41d4-8716-446655440000',
      '550e8400-e29b-41d4-B716-446655440000',
    ])('isValidUuid accepts %s', (id) => {
      expect(isValidUuid(id)).toBe(true);
      expect(defaultValidator(id)).toBe(true);
    });

    it.each([
      '',
      'not-a-uuid',
      '550e8400-e29b-51d4-a716-446655440000',
      '550e8400-e29b-11d4-a716-446655440000',
      '550e8400-e29b-41d4-c716-446655440000',
      '550e8400-e29b-41d4-a716-44665544000',
      '550e8400-e29b-41d4-a716-4466554400000',
      '550e8400xe29b-41d4-a716-446655440000',
      '550e8400-e29b-41d4-a716-44665544000g',
      '550e8400-e29b-41d4-a716-446655440000 ',
      'my-id-12345678901234567890123456789012',
    ])('isValidUuid rejects %j', (id) => {
      expect(isValidUuid(id)).toBe(false);
      expect(defaultValidator(id)).toBe(false);
    });

    it('defaultValidator is exactly isValidUuid', () => {
      expect(defaultValidator).toBe(isValidUuid);
    });

    it.each(['abc123', 'my-id-123', 'my_id_456', 'ABC-XYZ', 'a', 'Z', '0', '-', '_'])(
      'isSafeId accepts %s',
      (id) => {
        expect(isSafeId(id)).toBe(true);
      }
    );

    it.each([
      '',
      'id with space',
      'id\r\ninjected',
      'id\rinjected',
      'id\ninjected',
      'id\x00null',
      'id\x1fcontrol',
      'id\x7fdel',
      'id:colon',
      'id.dot',
      'id~tilde',
      'id+plus',
      'id=eq',
      'id/slash',
      'café',
    ])('isSafeId rejects %j', (id) => {
      expect(isSafeId(id)).toBe(false);
    });

    it('length and validateId boundaries are exact', () => {
      expect(isValidLength('')).toBe(false);
      expect(isValidLength('a')).toBe(true);
      expect(isValidLength('a'.repeat(128))).toBe(true);
      expect(isValidLength('a'.repeat(129))).toBe(false);
      expect(isValidLength('a'.repeat(10), 10)).toBe(true);
      expect(isValidLength('a'.repeat(11), 10)).toBe(false);
      expect(isValidLength('a', 0)).toBe(false);
      expect(isValidLength('a', -1)).toBe(false);
      expect(validateId('safe-id-123')).toBe(true);
      expect(validateId('a'.repeat(129))).toBe(false);
      expect(validateId('unsafe\r\nid')).toBe(false);
      expect(validateId('unsafe:id')).toBe(false);
      expect(validateId('')).toBe(false);
    });

    it('createValidator and permissiveValidator boundaries are exact', () => {
      const v10 = createValidator(10);
      expect(v10('a'.repeat(10))).toBe(true);
      expect(v10('a'.repeat(11))).toBe(false);
      expect(v10('bad:id')).toBe(false);
      expect(v10('')).toBe(false);
      expect(createValidator()('a'.repeat(128))).toBe(true);
      expect(createValidator()('a'.repeat(129))).toBe(false);
      expect(permissiveValidator('my-custom-id-123')).toBe(true);
      expect(permissiveValidator('a'.repeat(129))).toBe(true);
      expect(permissiveValidator('a'.repeat(10000))).toBe(true);
      expect(permissiveValidator('')).toBe(false);
      expect(permissiveValidator('bad\r\nid')).toBe(false);
    });
  });

  describe('trust matrix', () => {
    const CUSTOM = 'my-custom-non-uuid-id';
    const cases: Array<{
      label: string;
      options: RequestIdOptions;
      headers?: Record<string, string>;
      generated?: string;
      expected: string;
      genCalls: number;
    }> = [
      { label: 'default ignores valid uuid', options: {}, headers: { 'X-Request-Id': INCOMING }, expected: GENERATED, genCalls: 1 },
      { label: 'trustIncoming false ignores valid uuid', options: { trustIncoming: false }, headers: { 'X-Request-Id': INCOMING }, expected: GENERATED, genCalls: 1 },
      { label: 'trusted valid uuid preserved', options: { trustIncoming: true }, headers: { 'X-Request-Id': INCOMING }, expected: INCOMING, genCalls: 0 },
      { label: 'trusted uppercase preserved byte-for-byte', options: { trustIncoming: true }, headers: { 'X-Request-Id': '550E8400-E29B-41D4-A716-446655440000' }, expected: '550E8400-E29B-41D4-A716-446655440000', genCalls: 0 },
      { label: 'trusted invalid regenerated', options: { trustIncoming: true }, headers: { 'X-Request-Id': 'invalid-not-uuid' }, expected: GENERATED, genCalls: 1 },
      { label: 'trusted empty regenerated', options: { trustIncoming: true }, headers: { 'X-Request-Id': '' }, expected: GENERATED, genCalls: 1 },
      { label: 'trusted absent generated', options: { trustIncoming: true }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted custom preserved', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': CUSTOM }, expected: CUSTOM, genCalls: 0 },
      { label: 'permissive trusted CRLF regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'ab\r\nX-Injected: evil' }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted NUL regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'ab\x00evil' }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted colon regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'id:with:colons' }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted space regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'id with space' }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted non-ascii regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'café-id' }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive trusted exactly 128 preserved', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'a'.repeat(128) }, expected: 'a'.repeat(128), genCalls: 0 },
      { label: 'permissive trusted 129 regenerated', options: { trustIncoming: true, validator: permissiveValidator }, headers: { 'X-Request-Id': 'a'.repeat(129) }, expected: GENERATED, genCalls: 1 },
      { label: 'permissive maxLength10 at-limit preserved', options: { trustIncoming: true, validator: permissiveValidator, maxLength: 10 }, headers: { 'X-Request-Id': 'abcdefghij' }, generated: 'gen-123', expected: 'abcdefghij', genCalls: 0 },
      { label: 'permissive maxLength10 over-limit regenerated', options: { trustIncoming: true, validator: permissiveValidator, maxLength: 10 }, headers: { 'X-Request-Id': 'abcdefghijk' }, generated: 'gen-123', expected: 'gen-123', genCalls: 1 },
      { label: 'default validator maxLength50 rejects long trusted id', options: { trustIncoming: true, maxLength: 50 }, headers: { 'X-Request-Id': `${'a'.repeat(200)}-${INCOMING}` }, expected: GENERATED, genCalls: 1 },
    ];

    it.each(cases)('$label', async ({ options, headers, generated, expected, genCalls }) => {
      const generator = vi.fn(() => generated ?? GENERATED);
      const middleware = requestId({ ...options, generator });
      const ctx = mockCtx(headers);

      await middleware(ctx as never, ctx.next);

      expect(generator.mock.calls).toEqual(genCalls === 0 ? [] : [[]]);
      expectEcho(ctx, 'requestId', expected);
    });
  });

  describe('options matrix', () => {
    const cases: Array<{
      label: string;
      options: RequestIdOptions;
      headers?: Record<string, string>;
      stateKey: string;
      header: string;
      expected: string;
      expose: boolean;
    }> = [
      { label: 'custom header trusted', options: { header: 'X-Custom-Id', trustIncoming: true }, headers: { 'X-Custom-Id': INCOMING }, stateKey: 'requestId', header: 'X-Custom-Id', expected: INCOMING, expose: true },
      { label: 'custom header case-insensitive read', options: { header: 'X-CuStOm', trustIncoming: true }, headers: { 'x-custom': INCOMING }, stateKey: 'requestId', header: 'X-CuStOm', expected: INCOMING, expose: true },
      { label: 'custom state key', options: { stateKey: 'myRequestId' }, stateKey: 'myRequestId', header: 'X-Request-Id', expected: GENERATED, expose: true },
      { label: 'exposeHeader false', options: { exposeHeader: false }, stateKey: 'requestId', header: 'X-Request-Id', expected: GENERATED, expose: false },
      { label: 'all options combined untrusted', options: { header: 'X-My-Request', trustIncoming: false, stateKey: 'myId' }, headers: { 'X-My-Request': INCOMING }, stateKey: 'myId', header: 'X-My-Request', expected: GENERATED, expose: true },
    ];

    it.each(cases)('$label', async ({ options, headers, stateKey, header, expected, expose }) => {
      const middleware = requestId({ generator: () => GENERATED, ...options });
      const ctx = mockCtx(headers);

      await middleware(ctx as never, ctx.next);

      if (expose) {
        expectEcho(ctx, stateKey, expected, header);
        expect(ctx._resp.size).toBe(1);
      } else {
        expect(ctx.state).toEqual({ [stateKey]: expected });
        expect(ctx._headerCalls).toEqual([]);
        expect(ctx._resp.size).toBe(0);
        expect(ctx._nextCalls()).toBe(1);
      }
    });

    it('prefers an explicit next argument over ctx.next', async () => {
      const middleware = requestId({ generator: () => GENERATED });
      const ctx = mockCtx();
      const explicitNext = vi.fn(async () => undefined);
      const callable = middleware as unknown as (
        c: RequestIdContext,
        next?: () => Promise<void>
      ) => Promise<void>;

      await callable(ctx, explicitNext);
      expect(explicitNext.mock.calls).toEqual([[]]);
      expect(ctx._nextCalls()).toBe(0);
      expect(ctx.state.requestId).toBe(GENERATED);

      const ctx2 = mockCtx();
      await callable(ctx2);
      expect(ctx2._nextCalls()).toBe(1);
    });

    it('creates 100 distinct ids across 100 sequential requests', async () => {
      const middleware = requestId();
      const ids: unknown[] = [];
      for (let i = 0; i < 100; i += 1) {
        const ctx = mockCtx();
        await middleware(ctx as never, ctx.next);
        ids.push(ctx.state.requestId);
        expect(ctx._resp.get('x-request-id')).toBe(ctx.state.requestId);
        expect(ctx._nextCalls()).toBe(1);
      }
      expect(new Set(ids).size).toBe(100);
      for (const id of ids) {
        expect(id).toMatch(V4);
        expect(String(id).length).toBe(36);
      }
    });
  });

  describe('correlationId and traceId factories', () => {
    const factories = [
      { make: correlationId, header: 'X-Correlation-Id', stateKey: 'correlationId' },
      { make: traceId, header: 'X-Trace-Id', stateKey: 'traceId' },
    ];

    it.each(factories)('$header/$stateKey trusted preserved, untrusted regenerated', async ({ make, header, stateKey }) => {
      const trusted = vi.fn(() => GENERATED);
      const ctxTrusted = mockCtx({ [header]: INCOMING });
      await make({ generator: trusted, trustIncoming: true })(ctxTrusted as never, ctxTrusted.next);
      expect(trusted.mock.calls).toEqual([]);
      expectEcho(ctxTrusted, stateKey, INCOMING, header);

      const ctxDefault = mockCtx({ [header]: INCOMING });
      await make({ generator: () => GENERATED })(ctxDefault as never, ctxDefault.next);
      expectEcho(ctxDefault, stateKey, GENERATED, header);
    });

    it('does not read X-Request-Id for correlation ids', async () => {
      const generator = vi.fn(() => GENERATED);
      const ctx = mockCtx({ 'X-Request-Id': INCOMING });
      await correlationId({ generator, trustIncoming: true })(ctx as never, ctx.next);
      expect(generator.mock.calls).toEqual([[]]);
      expectEcho(ctx, 'correlationId', GENERATED, 'X-Correlation-Id');
    });

    it('correlation factory overrides runtime header and stateKey options', async () => {
      const ctx = mockCtx({ 'X-Correlation-Id': INCOMING, 'X-Evil': GENERATED });
      const middleware = correlationId({
        generator: () => GENERATED,
        trustIncoming: true,
        header: 'X-Evil',
        stateKey: 'evil',
      } as never);
      await middleware(ctx as never, ctx.next);
      expectEcho(ctx, 'correlationId', INCOMING, 'X-Correlation-Id');
    });
  });

  describe('generated id fallback', () => {
    it.each([
      ['empty', () => ''],
      ['oversized', () => 'a'.repeat(200)],
      ['129 chars', () => 'a'.repeat(129)],
      ['unsafe space', () => 'bad id!'],
      ['CRLF', () => 'bad\r\nid'],
      ['colon', () => 'bad:id'],
    ])('custom generator returning %s falls back to exact v4', async (_label, generator) => {
      const ctx = mockCtx();
      await requestId({ generator })(ctx as never, ctx.next);
      const id = ctx.state.requestId;
      expect(id).toMatch(V4);
      expect(String(id).length).toBe(36);
      expect(ctx._resp.get('x-request-id')).toBe(id);
      expect(ctx._nextCalls()).toBe(1);
    });

    it('accepts a custom generated id at exactly 128 safe chars', async () => {
      const exactId = 'a'.repeat(128);
      const ctx = mockCtx();
      await requestId({ generator: () => exactId })(ctx as never, ctx.next);
      expectEcho(ctx, 'requestId', exactId);
    });
  });

  describe('config validation', () => {
    it.each([
      ['X-Bad\r\nHeader', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "X-Bad\r\nHeader". Header names must be valid HTTP tokens.'],
      ['X-Bad\x00Header', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "X-Bad\x00Header". Header names must be valid HTTP tokens.'],
      ['X Bad Header', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "X Bad Header". Header names must be valid HTTP tokens.'],
      ['', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "". Header names must be valid HTTP tokens.'],
      ['X:Bad', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "X:Bad". Header names must be valid HTTP tokens.'],
      ['X-Café', 'REQUEST_ID_INVALID_HEADER', '[@nextrush/request-id] Invalid header name: "X-Café". Header names must be valid HTTP tokens.'],
    ])('header name %j rejected with exact error contract', (header, code, message) => {
      const error = captureError(() => requestId({ header }));
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('RequestIdConfigError');
      expect(error.code).toBe(code);
      expect(error.status).toBe(500);
      expect(error.message).toBe(message);
      expect(error.toJSON()).toEqual({ schema: 'nextrush.error.v1', error: code, code, message, status: 500 });
      expect((error as unknown as Record<symbol, unknown>)[Symbol.for('nextrush.error.v1')]).toBe(true);
    });

    it('accepts valid HTTP token header names and uses them exactly', async () => {
      for (const header of ['X-Custom-Request-Id', 'X_Custom_ID', "!#$%&'*+.^_`|~-012AZaz"]) {
        const ctx = mockCtx();
        await requestId({ header, generator: () => GENERATED })(ctx as never, ctx.next);
        expectEcho(ctx, 'requestId', GENERATED, header);
      }
    });

    it.each(['__proto__', 'prototype', 'constructor'])('stateKey %s rejected exactly', (stateKey) => {
      const message = `[@nextrush/request-id] Unsafe stateKey: "${stateKey}". This key could cause prototype pollution.`;
      const error = captureError(() => requestId({ stateKey }));
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('RequestIdConfigError');
      expect(error.code).toBe('REQUEST_ID_UNSAFE_STATE_KEY');
      expect(error.status).toBe(500);
      expect(error.message).toBe(message);
      expect(error.toJSON()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'REQUEST_ID_UNSAFE_STATE_KEY',
        code: 'REQUEST_ID_UNSAFE_STATE_KEY',
        message,
        status: 500,
      });
    });

    it('accepts safe stateKeys including capitalized Constructor exactly', async () => {
      for (const stateKey of ['myRequestId', 'traceId', 'Constructor']) {
        const ctx = mockCtx();
        await requestId({ stateKey, generator: () => GENERATED })(ctx as never, ctx.next);
        expect(Object.keys(ctx.state)).toEqual([stateKey]);
        expect(ctx.state[stateKey]).toBe(GENERATED);
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  });

  describe('portability', () => {
    it('reports the missing crypto capability without a ReferenceError', async () => {
      vi.stubGlobal('crypto', undefined);
      vi.resetModules();

      const isolated = await import('../middleware');
      const error = captureError(() => isolated.requestId());

      expect(error.name).toBe('RequestIdConfigError');
      expect(error.code).toBe('REQUEST_ID_MISSING_GENERATOR');
      expect(error.status).toBe(500);
    });

    it('source files are exactly the six portable modules with no node imports or process refs', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const srcDir = path.join(import.meta.dirname, '..');
      const files = fs
        .readdirSync(srcDir)
        .filter((f) => f.endsWith('.ts'))
        .map((f) => path.join(srcDir, f))
        .sort();
      expect(files.map((f) => path.basename(f))).toEqual([
        'constants.ts',
        'errors.ts',
        'index.ts',
        'middleware.ts',
        'types.ts',
        'validation.ts',
      ]);
      for (const file of files) {
        const source = fs.readFileSync(file, 'utf8');
        expect(source, `${path.basename(file)} must not import node`).not.toMatch(/from ['"]node:/);
        expect(source, `${path.basename(file)} must not reference process`).not.toMatch(/\bprocess\b/);
      }
    });
  });
});
