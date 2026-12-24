import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('loadCoreStreams lazy loader retry behavior', () => {
  afterEach(() => {
    vi.doUnmock('@nextrush/stream');
    vi.resetModules();
  });

  function unwrapMockFactoryError(err: unknown): unknown {
    return err instanceof Error && err.cause !== undefined ? err.cause : err;
  }

  it('retries and succeeds after a transient @nextrush/stream load rejection', async () => {
    const transientError = new Error('transient @nextrush/stream load failure');
    let failRemaining = 1;
    let loadAttempts = 0;

    vi.resetModules();
    vi.doMock('@nextrush/stream', async (importOriginal) => {
      loadAttempts += 1;
      if (failRemaining > 0) {
        failRemaining -= 1;
        throw transientError;
      }
      return await importOriginal<typeof import('@nextrush/stream')>();
    });

    const { createApp } = await import('../application');
    const app = createApp({ router: createCompilableTestRouter() as never });
    const caughtErrors: unknown[] = [];

    app.get('/stream', async (ctx) => {
      try {
        await ctx.stream(async (writer) => {
          await writer.write('ok');
        });
      } catch (err) {
        caughtErrors.push(err);
        throw err;
      }
    });

    try {
      const firstRes = await app.fetch(new Request('http://localhost/stream'));
      expect(firstRes.status).toBe(500);
      expect(caughtErrors.map(unwrapMockFactoryError)).toEqual([transientError]);
      expect(loadAttempts).toBe(1);

      const secondRes = await app.fetch(new Request('http://localhost/stream'));
      expect(secondRes.status).toBe(200);
      expect(await secondRes.text()).toBe('ok');
      expect(loadAttempts).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('rejects cleanly on persistent @nextrush/stream load failures without unhandled rejections', async () => {
    const persistentError = new Error('persistent @nextrush/stream load failure');
    let loadAttempts = 0;
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown): void => {
      unhandledRejections.push(reason);
    };

    process.on('unhandledRejection', onUnhandledRejection);

    vi.resetModules();
    vi.doMock('@nextrush/stream', () => {
      loadAttempts += 1;
      throw persistentError;
    });

    const { createApp } = await import('../application');
    const app = createApp({ router: createCompilableTestRouter() as never });
    const caughtErrors: unknown[] = [];

    app.get('/stream', async (ctx) => {
      try {
        await ctx.stream(async (writer) => {
          await writer.write('never');
        });
      } catch (err) {
        caughtErrors.push(err);
        throw err;
      }
    });

    try {
      const firstRes = await app.fetch(new Request('http://localhost/stream'));
      const secondRes = await app.fetch(new Request('http://localhost/stream'));

      expect(firstRes.status).toBe(500);
      expect(secondRes.status).toBe(500);
      expect(caughtErrors.map(unwrapMockFactoryError)).toEqual([persistentError, persistentError]);
      expect(loadAttempts).toBe(2);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      await app.close();
    }
  });
});
