import { createError } from '@nextrush/errors';
import { describe, expect, it, vi } from 'vitest';
import { writeDefaultErrorResponse } from '../error-handler';
import { createMockContext } from './_shared/create-mock-context';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

function bodyFor(error: Error, isProduction = false): Record<string, unknown> {
  const ctx = createMockContext();
  writeDefaultErrorResponse(error, ctx, { logger, isProduction });
  const json = ctx.json as unknown as { mock: { calls: unknown[][] } };
  return json.mock.calls[0]?.[0] as Record<string, unknown>;
}

describe("the default error body carries the error's own code", () => {
  it("keeps a client parser error's code, message and status", () => {
    const error = Object.assign(new Error('Invalid JSON'), {
      name: 'BodyParserError',
      status: 400,
      code: 'INVALID_JSON',
    });

    expect(bodyFor(error)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'BodyParserError',
      message: 'Invalid JSON',
      code: 'INVALID_JSON',
      status: 400,
    });
  });

  it('preserves any other client-error code rather than relabelling it', () => {
    const error = Object.assign(new Error('Unsupported content type: "application/xml"'), {
      name: 'BodyParserError',
      status: 415,
      code: 'UNSUPPORTED_CONTENT_TYPE',
    });

    expect(bodyFor(error).code).toBe('UNSUPPORTED_CONTENT_TYPE');
  });

  it("derives the status's canonical code when the error carries none", () => {
    const notFound = Object.assign(new Error('no such file'), { status: 404 });
    expect(bodyFor(notFound).code).toBe('NOT_FOUND');
  });

  it('masks a 5xx body (code and message) and tags it with the schema', () => {
    const error = Object.assign(new Error('relation "users" does not exist'), {
      status: 503,
      code: 'DB_DOWN',
    });

    expect(bodyFor(error)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'Service Unavailable',
      message: 'Internal Server Error',
      code: 'INTERNAL_ERROR',
      status: 503,
    });
  });

  it('still serializes a NextRushError through its own toJSON()', () => {
    const error = createError(404, 'Not here');
    expect(bodyFor(error)).toEqual(error.toJSON());
  });

  it('fails closed on a 5xx NextRushError built with expose: true when production', () => {
    const error = createError(500, 'db password wrong', {
      expose: true,
      code: 'DB_DOWN',
      fix: 'internal runbook step',
      hint: 'replica lag',
      docs: 'https://internal.example/runbook',
      details: { query: 'SELECT secret' },
      cause: new Error('secret pg error'),
    });

    const body = bodyFor(error, true);
    expect(body).toEqual({
      schema: 'nextrush.error.v1',
      error: 'InternalServerError',
      code: 'DB_DOWN',
      message: 'Internal Server Error',
      status: 500,
    });
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('keeps the 5xx diagnostics visible outside production when expose: true', () => {
    const error = createError(500, 'visible in dev', { expose: true, fix: 'retry later' });

    const body = bodyFor(error, false);
    expect(body.message).toBe('visible in dev');
    expect(body.fix).toBe('retry later');
  });
});
