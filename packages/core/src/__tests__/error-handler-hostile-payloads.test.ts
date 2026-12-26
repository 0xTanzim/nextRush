import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { Context } from '@nextrush/types';
import { createError } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';
import { writeDefaultErrorResponse } from '../error-handler';

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
};

interface SerializableState {
  status: number;
  body: unknown;
  responded: boolean;
}

function serializingContext(): { ctx: Context; state: SerializableState } {
  const state: SerializableState = { status: 200, body: undefined, responded: false };
  const ctx = {
    get status(): number {
      return state.status;
    },
    set status(value: number) {
      state.status = value;
    },
    get responded(): boolean {
      return state.responded;
    },
    json(data: unknown): void {
      state.body = JSON.parse(JSON.stringify(data)) as unknown;
      state.responded = true;
    },
  } as unknown as Context;
  return { ctx, state };
}

describe('default error responder hostile payloads', () => {
  it('serializes BigInt and circular details without throwing or degrading the response', () => {
    const circular: Record<string, unknown> = { label: 'loop' };
    circular.self = circular;
    const error = createError(400, 'Bad request', {
      details: { big: 10n, loop: circular },
    });
    const { ctx, state } = serializingContext();

    writeDefaultErrorResponse(error, ctx, { logger, isProduction: false });

    expect(state.status).toBe(400);
    expect(state.responded).toBe(true);
    const body = state.body as Record<string, unknown>;
    expect(body.code).toBe(error.code);
    expect(body.details).toEqual({
      big: '10',
      loop: { label: 'loop', self: '[Circular]' },
    });
  });

  it('contains a throwing getter and a throwing toJSON without aborting the responder', () => {
    const getterHostile = {
      get broken(): string {
        throw new Error('getter exploded');
      },
      ok: 'value',
    };
    const toJsonHostile = {
      toJSON(): string {
        throw new Error('toJSON exploded');
      },
    };
    const error = createError(422, 'Unprocessable', {
      details: { getterHostile, toJsonHostile },
    });
    const { ctx, state } = serializingContext();

    writeDefaultErrorResponse(error, ctx, { logger, isProduction: false });

    expect(state.status).toBe(422);
    expect(state.body).toMatchObject({
      status: 422,
      details: {
        getterHostile: { ok: 'value', broken: '[Unserializable]' },
        toJsonHostile: '[Unserializable]',
      },
    });
  });

  it('keeps ordinary details unchanged', () => {
    const error = createError(400, 'Bad request', { details: { field: 'email', value: 'x' } });
    const { ctx, state } = serializingContext();

    writeDefaultErrorResponse(error, ctx, { logger, isProduction: false });

    expect(state.body).toMatchObject({
      status: 400,
      details: { field: 'email', value: 'x' },
    });
  });

  it('reads a direct or lazily materialized trace id into the error body', () => {
    const telemetryKey = TELEMETRY_CARRIER_KEY;
    const direct = createError(400, 'Bad request');
    const directCtx = serializingContext();
    (directCtx.ctx as unknown as Record<PropertyKey, unknown>)[telemetryKey] = {
      token: { traceCtx: { traceId: 'trace-direct' } },
    };
    writeDefaultErrorResponse(direct, directCtx.ctx, { logger, isProduction: false });
    expect((directCtx.state.body as Record<string, unknown>).traceId).toBe('trace-direct');

    const lazy = createError(400, 'Bad request');
    const lazyCtx = serializingContext();
    (lazyCtx.ctx as unknown as Record<PropertyKey, unknown>)[telemetryKey] = {
      token: { traceCtx: { traceId: 'trace-lazy' } },
    };
    writeDefaultErrorResponse(lazy, lazyCtx.ctx, { logger, isProduction: false });
    expect((lazyCtx.state.body as Record<string, unknown>).traceId).toBe('trace-lazy');

    const empty = createError(400, 'Bad request');
    const emptyCtx = serializingContext();
    (emptyCtx.ctx as unknown as Record<PropertyKey, unknown>)[telemetryKey] = {
      traceId: '',
      materialize: () => undefined,
    };
    writeDefaultErrorResponse(empty, emptyCtx.ctx, { logger, isProduction: false });
    expect((emptyCtx.state.body as Record<string, unknown>).traceId).toBeUndefined();

    const primitive = createError(400, 'Bad request');
    const primitiveCtx = serializingContext();
    (primitiveCtx.ctx as unknown as Record<PropertyKey, unknown>)[telemetryKey] = 42;
    writeDefaultErrorResponse(primitive, primitiveCtx.ctx, { logger, isProduction: false });
    expect((primitiveCtx.state.body as Record<string, unknown>).traceId).toBeUndefined();
  });

  it('coerces arrays, non-finite numbers, dates, and excessive depth', () => {
    let deep: Record<string, unknown> = { leaf: true };
    for (let index = 0; index < 12; index += 1) {
      deep = { next: deep };
    }
    const error = createError(400, 'Bad request', {
      details: {
        list: [1n, undefined, () => 1, Symbol('s'), Number.POSITIVE_INFINITY],
        when: new Date('2020-01-01T00:00:00.000Z'),
        deep,
      },
    });
    const { ctx, state } = serializingContext();

    writeDefaultErrorResponse(error, ctx, { logger, isProduction: false });

    const details = (state.body as { details: Record<string, unknown> }).details;
    expect(details.list).toEqual(['1', null, null, null, null]);
    expect(details.when).toBe('2020-01-01T00:00:00.000Z');
    expect(JSON.stringify(details.deep)).toContain('[MaxDepth]');
  });
});
