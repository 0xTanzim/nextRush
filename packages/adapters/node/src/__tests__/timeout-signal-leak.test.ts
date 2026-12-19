import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createNodeContext } from '../context';

function makeFakeReqRes(): { req: IncomingMessage & EventEmitter; res: ServerResponse & EventEmitter } {
  const req = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/slow',
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
    complete: false,
  }) as unknown as IncomingMessage & EventEmitter;

  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    writableFinished: false,
    setHeader: () => {},
    getHeader: () => undefined,
    removeHeader: () => {},
    end: () => {},
    write: () => true,
  }) as unknown as ServerResponse & EventEmitter;

  return { req, res };
}

describe('NodeContext triggerTimeout signal and close-listener hygiene', () => {
  it('does not attach close listeners to req or res when triggerTimeout fires before signal is read', () => {
    const { req, res } = makeFakeReqRes();
    const ctx = createNodeContext(req, res);

    expect(req.listenerCount('close')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);

    const reason = new Error('custom timeout');
    ctx.triggerTimeout(reason);

    expect(req.listenerCount('close')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);

    const lateSignal = ctx.signal;
    expect(lateSignal.aborted).toBe(true);
    expect(lateSignal.reason).toBe(reason);
    expect(req.listenerCount('close')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
  });

  it('aborts an already-created signal and removes close listeners once closed', () => {
    const { req, res } = makeFakeReqRes();
    const ctx = createNodeContext(req, res);

    const sig = ctx.signal;
    expect(sig.aborted).toBe(false);
    expect(req.listenerCount('close')).toBe(1);
    expect(res.listenerCount('close')).toBe(1);

    ctx.triggerTimeout(new Error('timed out'));
    expect(sig.aborted).toBe(true);
    expect(req.listenerCount('close')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
  });
});
