import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

function createMockReq(): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/stream';
  req.headers = {};
  return req;
}

function createMockRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  vi.spyOn(res, 'writeHead').mockImplementation((status: number) => {
    res.statusCode = status;
    return res;
  });
  return res;
}

function unwrapMockError(err: unknown): unknown {
  return err instanceof Error && 'cause' in err ? err.cause : err;
}

describe('NODE_STREAMS lazy loader retry behavior', () => {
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

    const { NodeContext } = await import('../context');
    const firstCtx = new NodeContext(createMockReq(), createMockRes());
    const firstError = await firstCtx
      .stream(async (writer) => {
        await writer.write('ok');
      })
      .catch((err: unknown) => err);
    expect(unwrapMockError(firstError)).toBe(transientError);
    expect(loadAttempts).toBe(1);
    expect(runTextStream).not.toHaveBeenCalled();

    const secondCtx = new NodeContext(createMockReq(), createMockRes());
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

    const { NodeContext } = await import('../context');

    try {
      const firstCtx = new NodeContext(createMockReq(), createMockRes());
      const firstError = await firstCtx
        .stream(async (writer) => {
          await writer.write('never');
        })
        .catch((err: unknown) => err);
      expect(unwrapMockError(firstError)).toBe(persistentError);

      const secondCtx = new NodeContext(createMockReq(), createMockRes());
      const secondError = await secondCtx
        .stream(async (writer) => {
          await writer.write('never');
        })
        .catch((err: unknown) => err);
      expect(unwrapMockError(secondError)).toBe(persistentError);

      expect(loadAttempts).toBe(2);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
    }
  });
});
