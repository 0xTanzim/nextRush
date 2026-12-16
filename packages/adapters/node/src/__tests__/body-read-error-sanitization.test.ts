import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { NodeContext } from '../context';

function createMockReqRes(): { req: IncomingMessage; res: ServerResponse } {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'POST';
  req.url = '/upload';
  req.headers = { 'content-length': '10', 'content-type': 'application/json' };
  const resSocket = new Socket();
  const resReq = new IncomingMessage(resSocket);
  const res = new ServerResponse(resReq);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  vi.spyOn(res, 'writeHead').mockImplementation(() => res);
  return { req, res };
}

function startFastRead(ctx: NodeContext): Promise<unknown> {
  const fast = (
    ctx as unknown as {
      _readTextFastWithin: (
        limit: number,
        transform: (text: string) => unknown,
        onReadError: (err: unknown) => never,
      ) => Promise<unknown> | undefined;
    }
  )._readTextFastWithin(
    4096,
    (text) => text,
    (err) => {
      throw err;
    },
  );
  expect(fast).toBeDefined();
  return fast!;
}

describe('node fast body reads sanitize non-Error failures without leaking raw payloads', () => {
  it('rejects with the sanitized fallback when the request errors with a non-Error object', async () => {
    const { req, res } = createMockReqRes();
    const ctx = new NodeContext(req, res);
    const pending = startFastRead(ctx);
    req.emit('error', { secret: 'raw payload' });
    await expect(pending).rejects.toBeInstanceOf(Error);
    await expect(pending).rejects.toThrow('Request body read failed');
  });

  it('preserves a thrown string as the rejection Error message', async () => {
    const { req, res } = createMockReqRes();
    const ctx = new NodeContext(req, res);
    const pending = startFastRead(ctx);
    req.emit('error', 'raw string boom');
    await expect(pending).rejects.toThrow('raw string boom');
  });

  it('passes a real Error from the request through by identity', async () => {
    const { req, res } = createMockReqRes();
    const ctx = new NodeContext(req, res);
    const pending = startFastRead(ctx);
    const sentinel = new Error('real read failure');
    req.emit('error', sentinel);
    await expect(pending).rejects.toBe(sentinel);
  });
});
