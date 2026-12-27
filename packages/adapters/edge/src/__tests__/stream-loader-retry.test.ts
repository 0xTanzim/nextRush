import { afterEach, describe, expect, it, vi } from 'vitest';

describe('EDGE_STREAMS lazy loader retry behavior', () => {
  afterEach(() => {
    vi.doUnmock('@nextrush/stream');
    vi.resetModules();
  });

  it('retries and succeeds after a transient @nextrush/stream load rejection', async () => {
    const transientError = new Error('transient @nextrush/stream load failure');
    const runTextStream = vi.fn(async () => undefined);
    let failRemaining = 1;
    let loadAttempts = 0;

    vi.resetModules();
    vi.doMock('@nextrush/stream', () => {
      loadAttempts += 1;
      if (failRemaining > 0) {
        failRemaining -= 1;
        throw transientError;
      }
      return {
        runTextStream,
        runSSEStream: vi.fn(async () => undefined),
        runNDJSONStream: vi.fn(async () => undefined),
      };
    });

    const { EdgeContext } = await import('../context');
    const firstCtx = new EdgeContext(new Request('http://localhost/stream'));
    let firstErr: unknown;
    try {
      await firstCtx.stream(async (writer) => {
        await writer.write('ok');
      });
    } catch (err) {
      firstErr = err instanceof Error && 'cause' in err ? err.cause : err;
    }
    expect(firstErr).toBe(transientError);
    expect(loadAttempts).toBe(1);
    expect(runTextStream).not.toHaveBeenCalled();

    const secondCtx = new EdgeContext(new Request('http://localhost/stream'));
    await expect(
      secondCtx.stream(async (writer) => {
        await writer.write('ok');
      })
    ).resolves.toBeUndefined();
    expect(loadAttempts).toBe(2);
    expect(runTextStream).toHaveBeenCalledTimes(1);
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

    const { EdgeContext } = await import('../context');

    try {
      const firstCtx = new EdgeContext(new Request('http://localhost/stream'));
      let firstErr: unknown;
      try {
        await firstCtx.stream(async (writer) => {
          await writer.write('never');
        });
      } catch (err) {
        firstErr = err instanceof Error && 'cause' in err ? err.cause : err;
      }
      expect(firstErr).toBe(persistentError);

      const secondCtx = new EdgeContext(new Request('http://localhost/stream'));
      let secondErr: unknown;
      try {
        await secondCtx.stream(async (writer) => {
          await writer.write('never');
        });
      } catch (err) {
        secondErr = err instanceof Error && 'cause' in err ? err.cause : err;
      }
      expect(secondErr).toBe(persistentError);

      expect(loadAttempts).toBe(2);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
    }
  });
});
