import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { BadRequestError, NextRushError, notFoundHandler, toErrorEnvelope } from '../index';

const OPENAPI_SCHEMA_SOURCE = fileURLToPath(
  new URL('../../../middleware/openapi/src/generate.ts', import.meta.url),
);

function conformsToErrorEnvelopeSchema(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const envelope = value as Record<string, unknown>;
  return (
    envelope.schema === 'nextrush.error.v1' &&
    typeof envelope.error === 'string' &&
    typeof envelope.code === 'string' &&
    typeof envelope.message === 'string' &&
    typeof envelope.status === 'number' &&
    Number.isInteger(envelope.status)
  );
}

describe('nextrush.error.v1 OpenAPI schema conformance', () => {
  it('routes all framework-owned HTTP response emitters through the canonical envelope contract', () => {
    const emitters = [
      '../../../errors/src/middleware.ts',
      '../../../core/src/error-handler.ts',
      '../../../runtime/src/response-builder.ts',
      '../../../runtime/src/unanswered-response.ts',
      '../../../runtime/src/load-shedder.ts',
      '../../../runtime/src/web-runner.ts',
      '../../../runtime/src/native-routes.ts',
      '../../../adapters/node/src/adapter.ts',
      '../../../adapters/node/src/context.ts',
      '../../../adapters/bun/src/adapter.ts',
      '../../../adapters/serverless/src/vercel.ts',
      '../../../adapters/serverless/src/google.ts',
      '../../../class/src/pipeline-stages.ts',
      '../../../middleware/rate-limit/src/index.ts',
      '../../../middleware/csrf/src/middleware.ts',
      '../../../middleware/static/src/index.ts',
      '../../../middleware/health/src/middleware.ts',
      '../../../telemetry/src/core/endpoints.ts',
      '../../../telemetry/src/core/trace-stream.ts',
      '../../../observe/src/observe-endpoints.ts',
      '../../../profiler/src/handler.ts',
      '../../../create-nextrush/src/templates/example.ts',
      '../../../dev/src/app-entry/ax-worker.ts',
    ];

    for (const relativePath of emitters) {
      const source = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');
      expect(
        source.includes('nextrush.error.v1') ||
          source.includes('toErrorEnvelope(') ||
          source.includes('jsonErrorResponse(') ||
          source.includes('HealthHttpError(') ||
          source.includes('TelemetryEndpointError('),
        relativePath,
      ).toBe(true);
      expect(source, relativePath).not.toMatch(/ctx\.json\(\s*\{\s*error\s*:/);
    }

    const inlineContractSource = readFileSync(
      fileURLToPath(new URL('../../../core/src/compiler/inline-contract.ts', import.meta.url)),
      'utf8',
    );
    expect(inlineContractSource).toContain('new ValidationError(');
    expect(inlineContractSource).not.toMatch(/ctx\.json\(\s*\{\s*error\s*:/);
  });

  it('matches the required fields and property types in the OpenAPI schema', () => {
    const source = readFileSync(OPENAPI_SCHEMA_SOURCE, 'utf8');

    expect(source).toContain("required: ['schema', 'error', 'code', 'message', 'status']");
    expect(source).toContain("schema: { type: 'string', const: 'nextrush.error.v1' }");
    expect(source).toContain("error: { type: 'string' }");
    expect(source).toContain("code: { type: 'string' }");
    expect(source).toContain("message: { type: 'string' }");
    expect(source).toContain("status: { type: 'integer' }");
  });

  it('accepts development and production-redacted canonical envelopes', () => {
    const development = toErrorEnvelope(new BadRequestError('Invalid profile input'), {
      isProduction: false,
    });
    const production = toErrorEnvelope(
      new NextRushError('secret database detail', {
        status: 500,
        code: 'INTERNAL_ERROR',
        expose: true,
      }),
      { isProduction: true },
    );

    expect(conformsToErrorEnvelopeSchema(development)).toBe(true);
    expect(development).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'BadRequestError',
      code: 'BAD_REQUEST',
      message: 'Invalid profile input',
      status: 400,
    });
    expect(conformsToErrorEnvelopeSchema(production)).toBe(true);
    expect(production).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      status: 500,
    });
    expect(production.message).not.toContain('secret database detail');
  });

  it('normalizes plain errors and non-Error thrown values into canonical envelopes', () => {
    const plain = new Error('boom');
    const plainDev = toErrorEnvelope(plain, { isProduction: false, traceId: 'trace-123' });
    expect(conformsToErrorEnvelopeSchema(plainDev)).toBe(true);
    expect(plainDev).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'INTERNAL_ERROR',
      message: 'Internal Server Error',
      status: 500,
      traceId: 'trace-123',
    });

    const thrown = toErrorEnvelope('unexpected string failure');
    expect(conformsToErrorEnvelopeSchema(thrown)).toBe(true);
    expect(thrown.status).toBe(500);
    expect(thrown.schema).toBe('nextrush.error.v1');
  });

  it('falls back to base canonical envelope when overridden toJSON returns malformed output', () => {
    class MalformedJsonError extends NextRushError {
      override toJSON(): Record<string, unknown> {
        return {
          schema: 'wrong.schema',
          error: 123,
          code: null,
          message: undefined,
          status: '400',
          extraField: 'preserved',
          cause: { message: 'secret cause' },
          causeChain: [{ message: 'secret chain' }],
        };
      }
    }

    const err = new MalformedJsonError('Bad payload', {
      status: 400,
      code: 'BAD_PAYLOAD',
      expose: true,
      fix: 'Send valid JSON.',
    });

    const dev = toErrorEnvelope(err, { isProduction: false });
    expect(conformsToErrorEnvelopeSchema(dev)).toBe(true);
    expect(dev).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'MalformedJsonError',
      code: 'BAD_PAYLOAD',
      message: 'Bad payload',
      status: 400,
      fix: 'Send valid JSON.',
      extraField: 'preserved',
    });

    const prod = toErrorEnvelope(err, { isProduction: true });
    expect(conformsToErrorEnvelopeSchema(prod)).toBe(true);
    expect('cause' in prod).toBe(false);
    expect('causeChain' in prod).toBe(false);
  });

  it('falls back to base canonical envelope when overridden toJSON returns a non-integer status or non-object', () => {
    class FloatStatusError extends NextRushError {
      override toJSON(): Record<string, unknown> {
        return {
          schema: 'nextrush.error.v1',
          error: 'FloatStatusError',
          code: 'BAD_REQUEST',
          message: 'bad',
          status: 400.5,
        };
      }
    }

    class NullJsonError extends NextRushError {
      override toJSON(): Record<string, unknown> {
        return null as unknown as Record<string, unknown>;
      }
    }

    const floatEnv = toErrorEnvelope(
      new FloatStatusError('Invalid input', { status: 400, code: 'BAD_REQUEST', expose: true }),
    );
    expect(conformsToErrorEnvelopeSchema(floatEnv)).toBe(true);
    expect(floatEnv.status).toBe(400);

    const nullEnv = toErrorEnvelope(
      new NullJsonError('Missing body', { status: 400, code: 'MISSING_BODY', expose: true }),
    );
    expect(conformsToErrorEnvelopeSchema(nullEnv)).toBe(true);
    expect(nullEnv).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'NullJsonError',
      code: 'MISSING_BODY',
      message: 'Missing body',
      status: 400,
    });
  });

  it('preserves valid overridden toJSON without mutating the source object in production', () => {
    const sourcePayload: Record<string, unknown> = {
      schema: 'nextrush.error.v1',
      error: 'CustomError',
      code: 'CUSTOM_CODE',
      message: 'Custom message',
      status: 422,
      cause: { message: 'internal detail' },
      causeChain: [{ message: 'internal detail' }],
    };

    class ValidCustomError extends NextRushError {
      override toJSON(): Record<string, unknown> {
        return sourcePayload;
      }
    }

    const prod = toErrorEnvelope(
      new ValidCustomError('Custom message', { status: 422, code: 'CUSTOM_CODE', expose: true }),
      { isProduction: true },
    );

    expect(conformsToErrorEnvelopeSchema(prod)).toBe(true);
    expect(prod).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'CustomError',
      code: 'CUSTOM_CODE',
      message: 'Custom message',
      status: 422,
    });
    expect('cause' in prod).toBe(false);
    expect('causeChain' in prod).toBe(false);
    expect(sourcePayload.cause).toEqual({ message: 'internal detail' });
  });

  it('emits a canonical envelope from notFoundHandler on 404 responses', async () => {
    const json = vi.fn();
    const ctx = {
      responded: false,
      status: 404,
      json,
    } as unknown as Context;

    const mw = notFoundHandler('Route not found');
    await mw(ctx, async () => undefined);

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0]?.[0];
    expect(conformsToErrorEnvelopeSchema(body)).toBe(true);
    expect(body).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'NotFoundError',
      code: 'NOT_FOUND',
      message: 'Route not found',
      status: 404,
    });
  });
});
