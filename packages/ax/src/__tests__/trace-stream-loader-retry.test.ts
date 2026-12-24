import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('loadTraceStreams lazy loader retry behavior', () => {
  afterEach(() => {
    vi.doUnmock('@nextrush/stream');
    vi.resetModules();
  });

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

    const { createApp } = await import('@nextrush/core');
    const { trace } = await import('../runtime');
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
      const firstReport = await trace(app, '/stream');
      expect(firstReport.status).toBe(500);
      expect(caughtErrors.map((err) => (err instanceof Error && 'cause' in err ? err.cause : err))).toEqual([
        transientError,
      ]);
      expect(loadAttempts).toBe(1);

      const secondReport = await trace(app, '/stream');
      expect(secondReport.status).toBe(200);
      expect(secondReport.body).toBe('ok');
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

    const { createApp } = await import('@nextrush/core');
    const { trace } = await import('../runtime');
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
      const firstReport = await trace(app, '/stream');
      const secondReport = await trace(app, '/stream');

      expect(firstReport.status).toBe(500);
      expect(secondReport.status).toBe(500);
      expect(caughtErrors.map((err) => (err instanceof Error && 'cause' in err ? err.cause : err))).toEqual([
        persistentError,
        persistentError,
      ]);
      expect(loadAttempts).toBe(2);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      await app.close();
    }
  });
});
