import * as fc from 'fast-check';
import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../base';
import { BadRequestError, InternalServerError, NotFoundError } from '../http-errors';
import { errorHandler, notFoundHandler } from '../middleware';
import { ValidationError } from '../validation';

function createMockContext(): Context {
  const ctx = {
    method: 'GET',
    url: '/test',
    path: '/test',
    query: {},
    headers: {},
    ip: '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    next: vi.fn().mockResolvedValue(undefined),
    state: {},
    responded: false,
    raw: { req: {} as never, res: {} as never },
  } as unknown as Context;
  return ctx;
}

const noop = async (): Promise<void> => {};

describe('errorHandler', () => {
  describe('basic functionality', () => {
    it('should pass through when no error', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        ctx.json({ ok: true });
      });

      expect(ctx.json).toHaveBeenCalledWith({ ok: true });
    });

    it('should catch and handle HttpError', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new NotFoundError('User not found');
      });

      expect(ctx.status).toBe(404);
      expect(ctx.json).toHaveBeenCalledWith({
        schema: 'nextrush.error.v1',
        error: 'NotFoundError',
        message: 'User not found',
        code: 'NOT_FOUND',
        status: 404,
      });
    });

    it('should catch and handle regular Error', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new Error('Something went wrong');
      });

      expect(ctx.status).toBe(500);
      expect(ctx.json).toHaveBeenCalledWith({
        schema: 'nextrush.error.v1',
        error: 'Internal Server Error',
        message: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
        status: 500,
      });
    });

  });

  describe('includeStack option', () => {
    it('should include stack when enabled', async () => {
      const handler = errorHandler({ includeStack: true });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new BadRequestError('Invalid');
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(Array.isArray(jsonCall.stack)).toBe(true);
    });

    it('should not include stack by default', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new BadRequestError('Invalid');
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(jsonCall.stack).toBeUndefined();
    });

    describe('production guard (SEC-14)', () => {
      it('ignores includeStack: true in production and logs exactly one warning', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const handler = errorHandler({ includeStack: true, isProduction: true });
        const ctx = createMockContext();

        await handler(ctx, async () => {
          throw new BadRequestError('Invalid');
        });

        const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
        expect(jsonCall.stack).toBeUndefined();
        const sec14Warnings = warnSpy.mock.calls.filter((call) =>
          String(call[0]).includes('includeStack')
        );
        expect(sec14Warnings).toHaveLength(1);
        warnSpy.mockRestore();
      });

      it('warns only once across multiple requests in production, not once per request', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const handler = errorHandler({ includeStack: true, isProduction: true });

        for (let i = 0; i < 3; i++) {
          const ctx = createMockContext();
          await handler(ctx, async () => {
            throw new BadRequestError('Invalid');
          });
        }

        const sec14Warnings = warnSpy.mock.calls.filter((call) =>
          String(call[0]).includes('includeStack')
        );
        expect(sec14Warnings).toHaveLength(1);
        warnSpy.mockRestore();
      });

      it('preserves development behavior — stack is present when isProduction is false', async () => {
        const handler = errorHandler({ includeStack: true, isProduction: false });
        const ctx = createMockContext();

        await handler(ctx, async () => {
          throw new BadRequestError('Invalid');
        });

        const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
        expect(Array.isArray(jsonCall.stack)).toBe(true);
      });

      it('a plain (non-HttpError) Error never exposes its message in production, with or without includeStack', async () => {
        const handler = errorHandler({ includeStack: true, isProduction: true });
        const ctx = createMockContext();

        await handler(ctx, async () => {
          throw new Error('internal db connection string: postgres://secret');
        });

        const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
        expect(jsonCall.stack).toBeUndefined();
        expect(JSON.stringify(jsonCall)).not.toContain('postgres://secret');
        expect(jsonCall.message).toBe('Internal Server Error');
      });
    });
  });

  describe('logger option', () => {
    it('does not log raw errors or stacks in production', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handler = errorHandler({ isProduction: true });
      const ctx = createMockContext();
      const error = new Error('private database password=secret');

      await handler(ctx, async () => { throw error; });

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy.mock.calls[0]).toEqual(['[ERROR] GET /test: Internal Server Error']);
      errorSpy.mockRestore();
    });

    it('should call custom logger', async () => {
      const logger = vi.fn();
      const handler = errorHandler({ logger });
      const ctx = createMockContext();
      const error = new NotFoundError('Not found');

      await handler(ctx, async () => {
        throw error;
      });

      expect(logger).toHaveBeenCalledWith(error, ctx);
    });

    it('should use default logger', async () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new NotFoundError('Not found');
      });

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should log 5xx errors as error level', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new InternalServerError('Server error');
      });

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('transform option', () => {
    it('should use custom transform', async () => {
      const transform = vi.fn().mockReturnValue({ customError: true });
      const handler = errorHandler({ transform });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new BadRequestError('Invalid');
      });

      expect(transform).toHaveBeenCalled();
      expect(ctx.json).toHaveBeenCalledWith({ customError: true });
    });
  });

  describe('ValidationError serialization (regression)', () => {
    it('includes `issues` in the response body for a ValidationError', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new ValidationError([
          { path: 'body.email', message: 'Invalid email address' },
          { path: 'body.name', message: 'Name is required' },
        ]);
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(jsonCall.issues).toEqual([
        { path: 'body.email', message: 'Invalid email address' },
        { path: 'body.name', message: 'Name is required' },
      ]);
      expect(jsonCall.code).toBe('VALIDATION_ERROR');
      expect(ctx.status).toBe(400);
    });

    it('never leaks the raw `received` value for a ValidationError', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new ValidationError([
          { path: 'body.password', message: 'Invalid', received: 'super-secret-value' },
        ]);
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(JSON.stringify(jsonCall)).not.toContain('super-secret-value');
    });
  });

  describe('handlers option', () => {
    it('should use custom handler for specific error type', async () => {
      const customHandler = vi.fn();
      const handlers = new Map<
        new (...args: unknown[]) => Error,
        (error: Error, ctx: Context) => void
      >([[NotFoundError as unknown as new (...args: unknown[]) => Error, customHandler]]);
      const handler = errorHandler({ handlers });
      const ctx = createMockContext();
      const error = new NotFoundError('Not found');

      await handler(ctx, async () => {
        throw error;
      });

      expect(customHandler).toHaveBeenCalledWith(error, ctx);
      expect(ctx.json).not.toHaveBeenCalled();
    });

    it('should fall back to default for unhandled types', async () => {
      const customHandler = vi.fn();
      const handlers = new Map<
        new (...args: unknown[]) => Error,
        (error: Error, ctx: Context) => void
      >([[NotFoundError as unknown as new (...args: unknown[]) => Error, customHandler]]);
      const handler = errorHandler({ handlers });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new BadRequestError('Invalid');
      });

      expect(customHandler).not.toHaveBeenCalled();
      expect(ctx.json).toHaveBeenCalled();
    });
  });

  describe('error details', () => {
    it('should include details for exposed errors', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new BadRequestError('Invalid', { details: { field: 'email' } });
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(jsonCall.details).toEqual({ field: 'email' });
    });

    it('should not include details for non-exposed errors', async () => {
      const handler = errorHandler();
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new InternalServerError('Error');
      });

      const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(jsonCall.details).toBeUndefined();
    });
  });

  describe('validationErrorStatus', () => {
    it('should map default ValidationError status 400 to validationErrorStatus', async () => {
      const handler = errorHandler({ validationErrorStatus: 422 });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new ValidationError([{ path: 'email', message: 'invalid email' }]);
      });

      expect(ctx.status).toBe(422);
      expect(ctx.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 422,
          code: 'VALIDATION_ERROR',
        })
      );
    });

    it('should preserve explicit custom status when error already specified one', async () => {
      const handler = errorHandler({ validationErrorStatus: 422 });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new ValidationError([{ path: 'email', message: 'invalid email' }], 'Validation failed', 409);
      });

      expect(ctx.status).toBe(409);
      expect(ctx.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 409,
        })
      );
    });

    it('should throw RangeError at construction if validationErrorStatus is out of range', () => {
      expect(() => errorHandler({ validationErrorStatus: 200 })).toThrow(RangeError);
      expect(() => errorHandler({ validationErrorStatus: 500 })).toThrow(RangeError);
      expect(() => errorHandler({ validationErrorStatus: 422.5 })).toThrow(RangeError);
    });

    it('should accept concrete subclasses with required constructor params in handlers without casts', async () => {
      class DomainNotFoundError extends Error {
        readonly resourceId: string;
        constructor(resourceId: string) {
          super(`Missing ${resourceId}`);
          this.resourceId = resourceId;
        }
      }
      const handlers = new Map<
        abstract new (...args: never[]) => Error,
        (error: Error, ctx: Context) => void
      >([
        [
          DomainNotFoundError,
          (err, c) => {
            c.status = 404;
            c.json({ ok: false, error: err.message });
          },
        ],
      ]);
      const handler = errorHandler({ handlers });
      const ctx = createMockContext();

      await handler(ctx, async () => {
        throw new DomainNotFoundError('u_1');
      });

      expect(ctx.status).toBe(404);
      expect(ctx.json).toHaveBeenCalledWith({ ok: false, error: 'Missing u_1' });
    });

    it('should run mapError before logger, redact unmapped 5xx, and propagate requestId', async () => {
      class DomainRuleError extends Error {}
      class DatabaseError extends Error {}
      const logSpy = vi.fn();
      const handler = errorHandler({
        isProduction: true,
        logger: logSpy,
        mapError: (err) => {
          if (err instanceof DomainRuleError) {
            return new ValidationError([{ path: 'quota', message: err.message }], err.message, 422);
          }
          return undefined;
        },
      });

      const ctx1 = createMockContext();
      (ctx1 as { state: Record<string, unknown> }).state = { requestId: 'req-422' };
      await handler(ctx1, async () => {
        throw new DomainRuleError('Quota exceeded');
      });
      expect(ctx1.status).toBe(422);
      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(logSpy.mock.calls[0]?.[0]).toBeInstanceOf(ValidationError);
      expect(ctx1.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 422,
          message: 'Quota exceeded',
          requestId: 'req-422',
        })
      );

      const ctx2 = createMockContext();
      (ctx2 as { state: Record<string, unknown> }).state = { requestId: 'req-500' };
      await handler(ctx2, async () => {
        throw new DatabaseError('SELECT password FROM users');
      });
      expect(ctx2.status).toBe(500);
      expect(ctx2.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 500,
          message: 'Internal Server Error',
          requestId: 'req-500',
        })
      );
    });

    it('should fail closed without recursion when mapError throws', async () => {
      const handler = errorHandler({
        isProduction: true,
        logger: vi.fn(),
        mapError: () => {
          throw new Error('mapper crash');
        },
      });
      const ctx = createMockContext();
      await handler(ctx, async () => {
        throw new Error('original');
      });
      expect(ctx.status).toBe(500);
      expect(ctx.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 500,
          message: 'Internal Server Error',
        })
      );
    });
  });
});

describe('notFoundHandler', () => {
  it('should support custom render object and direct-write returning undefined without double response', async () => {
    const ctx1 = createMockContext();
    ctx1.status = 404;
    await notFoundHandler({
      render: (c) => ({ ok: false, error: 'Custom missing', path: c.path }),
    })(ctx1, noop);
    expect(ctx1.json).toHaveBeenCalledTimes(1);
    expect(ctx1.json).toHaveBeenCalledWith({
      ok: false,
      error: 'Custom missing',
      path: ctx1.path,
    });

    const ctx2 = createMockContext();
    ctx2.status = 404;
    await notFoundHandler({
      render: (c) => {
        c.json({ ok: false, direct: true });
        (c as { responded: boolean }).responded = true;
      },
    })(ctx2, noop);
    expect(ctx2.json).toHaveBeenCalledTimes(1);
    expect(ctx2.json).toHaveBeenCalledWith({ ok: false, direct: true });
  });

  it('should attach requestId from ctx.state on default 404 envelope', async () => {
    const ctx = createMockContext();
    ctx.status = 404;
    (ctx as { state: Record<string, unknown> }).state = { requestId: 'req-404' };
    await notFoundHandler('Route missing')(ctx, noop);
    expect(ctx.json).toHaveBeenCalledWith(
      expect.objectContaining({
        schema: 'nextrush.error.v1',
        code: 'NOT_FOUND',
        message: 'Route missing',
        status: 404,
        requestId: 'req-404',
      })
    );
  });
  it('should return 404 response', async () => {
    const handler = notFoundHandler();
    const ctx = createMockContext();
    ctx.status = 404;

    await handler(ctx, noop);

    expect(ctx.status).toBe(404);
    expect(ctx.json).toHaveBeenCalledWith({
      schema: 'nextrush.error.v1',
      error: 'NotFoundError',
      message: 'Not Found',
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('should accept custom message', async () => {
    const handler = notFoundHandler('Resource does not exist');
    const ctx = createMockContext();
    ctx.status = 404;

    await handler(ctx, noop);

    expect(ctx.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Resource does not exist' })
    );
  });

  it('should not handle 200 status (response was sent)', async () => {
    const handler = notFoundHandler();
    const ctx = createMockContext();
    ctx.status = 200;

    await handler(ctx, noop);

    expect(ctx.status).toBe(200);
    expect(ctx.json).not.toHaveBeenCalled();
  });

  it('should not override non-404/200 status', async () => {
    const handler = notFoundHandler();
    const ctx = createMockContext();
    ctx.status = 201;

    await handler(ctx, noop);

    expect(ctx.status).toBe(201);
    expect(ctx.json).not.toHaveBeenCalled();
  });
});

describe('Integration scenarios', () => {
  it('should work with errorHandler and notFoundHandler together', async () => {
    const errHandler = errorHandler();
    const notFoundHdlr = notFoundHandler();
    const ctx = createMockContext();
    ctx.status = 404;

    await errHandler(ctx, async () => {
      await notFoundHdlr(ctx, noop);
    });

    expect(ctx.status).toBe(404);
    expect(ctx.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('should handle validation errors with details', async () => {
    const errHandler = errorHandler();
    const ctx = createMockContext();

    await errHandler(ctx, async () => {
      throw new BadRequestError('Validation failed', {
        details: {
          issues: [
            { path: 'email', message: 'Invalid email' },
            { path: 'name', message: 'Name is required' },
          ],
        },
      });
    });

    const jsonCall = (ctx.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(jsonCall.details.issues).toHaveLength(2);
  });

  it('does not overwrite status or body when downstream throws after response is already committed', async () => {
    const logger = vi.fn();
    const errHandler = errorHandler({ logger });
    const ctx = createMockContext();
    ctx.status = 200;

    await errHandler(ctx, async () => {
      (ctx as { responded: boolean }).responded = true;
      throw new Error('post-send failure');
    });

    expect(logger).toHaveBeenCalledTimes(1);
    expect(ctx.status).toBe(200);
    expect(ctx.json).not.toHaveBeenCalled();
  });

  describe('logMinStatus', () => {
    it.each([99, 600, 400.5, Number.NaN, Number.POSITIVE_INFINITY, -1])(
      'rejects invalid logMinStatus (%s) with RangeError',
      (invalid) => {
        expect(() => errorHandler({ logMinStatus: invalid })).toThrow(RangeError);
      }
    );

    it('suppresses custom and default logger below logMinStatus while still writing response', async () => {
      const logger = vi.fn();
      const errHandler = errorHandler({ logger, logMinStatus: 500 });
      const ctx404 = createMockContext();

      await errHandler(ctx404, async () => {
        throw new NotFoundError('missing');
      });

      expect(logger).not.toHaveBeenCalled();
      expect(ctx404.status).toBe(404);
      expect(ctx404.json).toHaveBeenCalledTimes(1);

      const ctx500 = createMockContext();
      await errHandler(ctx500, async () => {
        throw new InternalServerError('boom');
      });

      expect(logger).toHaveBeenCalledTimes(1);
      expect(ctx500.status).toBe(500);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const defaultFiltered = errorHandler({ logMinStatus: 500 });
        await defaultFiltered(createMockContext(), async () => {
          throw new BadRequestError('bad');
        });
        expect(warnSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });

    it('applies validationErrorStatus override before evaluating logMinStatus', async () => {
      const logger = vi.fn();
      const handler422 = errorHandler({
        logger,
        validationErrorStatus: 422,
        logMinStatus: 422,
      });
      await handler422(createMockContext(), async () => {
        throw new ValidationError([{ path: 'email', message: 'invalid' }]);
      });
      expect(logger).toHaveBeenCalledTimes(1);

      const loggerSuppressed = vi.fn();
      const handler423 = errorHandler({
        logger: loggerSuppressed,
        validationErrorStatus: 422,
        logMinStatus: 423,
      });
      await handler423(createMockContext(), async () => {
        throw new ValidationError([{ path: 'email', message: 'invalid' }]);
      });
      expect(loggerSuppressed).not.toHaveBeenCalled();
    });

    it('property: logs if and only if effective HTTP status >= logMinStatus', async () => {
      await fc.assert(
        fc.property(
          fc.integer({ min: 100, max: 599 }),
          fc.integer({ min: 100, max: 599 }),
          async (errStatus, threshold) => {
            const logger = vi.fn();
            const errHandler = errorHandler({ logger, logMinStatus: threshold });
            const ctx = createMockContext();

            await errHandler(ctx, async () => {
              throw new HttpError(errStatus, 'status error');
            });

            expect(logger).toHaveBeenCalledTimes(errStatus >= threshold ? 1 : 0);
            expect(ctx.status).toBe(errStatus);
          }
        ),
        { seed: 20261229, numRuns: 50 }
      );
    });
  });
});
