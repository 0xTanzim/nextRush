import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ResponseState } from '@nextrush/runtime/core';
import { DRAIN_STATE_KEY, NodeContext, type NodeContextOptions } from '../context';

function makeNodeContext(): NodeContext {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/ok';
  const res = new ServerResponse(req);
  return new NodeContext(req, res);
}

describe('NodeContext.nodeHeaders multi-value and case-insensitive special headers', () => {
  it('accumulates repeated headers in order and avoids duplicate content-length or Connection casing', () => {
    const ctx = makeNodeContext();
    const record = new ResponseState();
    record.status = 200;
    for (let i = 0; i < 20; i++) {
      record.append('set-cookie', `c${String(i)}=v${String(i)}`);
    }
    record.set('content-length', '999');
    record.set('connection', 'keep-alive');

    const headers = (
      ctx as unknown as {
        nodeHeaders(
          rec: ResponseState,
          body: string | Uint8Array | null,
          draining?: boolean
        ): Record<string, string | string[] | undefined>;
      }
    ).nodeHeaders(record, 'hello', true);

    expect(headers['set-cookie']).toHaveLength(20);
    expect((headers['set-cookie'] as string[])[0]).toBe('c0=v0');
    expect((headers['set-cookie'] as string[])[19]).toBe('c19=v19');
    expect(headers['Content-Length']).toBe('5');
    expect(headers['content-length']).toBeUndefined();
    expect(headers['connection']).toBe('keep-alive');
    expect(headers['Connection']).toBeUndefined();
  });

  it('does not append a duplicate Connection: close header in flushBareJson when connection is already set while draining', () => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/ok';
    req.httpVersionMajor = 1;
    const res = new ServerResponse(req);
    let capturedHead: unknown;
    res.writeHead = ((_status: number, head?: unknown) => {
      capturedHead = head;
      return res;
    }) as typeof res.writeHead;
    res.end = (() => res) as typeof res.end;

    const ctx = new NodeContext(
      req,
      res,
      { [DRAIN_STATE_KEY]: { draining: true } } as NodeContextOptions
    );
    ctx.set('CONNECTION', 'keep-alive');
    ctx.json({ ok: true });
    ctx.flushResponse();

    expect(Array.isArray(capturedHead)).toBe(false);
    const bag = capturedHead as Record<string, unknown>;
    expect(bag['CONNECTION']).toBe('keep-alive');
    expect(bag['Connection']).toBeUndefined();
  });

  it('does not emit duplicate Connection headers on the native writeHead flat-array path while draining', () => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/ok';
    req.httpVersionMajor = 1;
    const res = new ServerResponse(req);
    const ctx = new NodeContext(
      req,
      res,
      { [DRAIN_STATE_KEY]: { draining: true } } as NodeContextOptions
    );
    ctx.set('Connection', 'keep-alive');
    ctx.json({ ok: true });
    ctx.flushResponse();

    const rawHeader = (res as unknown as { _header?: string })._header ?? '';
    const connLines = rawHeader
      .split('\r\n')
      .filter((line) => line.toLowerCase().startsWith('connection:'));
    expect(connLines).toEqual(['Connection: keep-alive']);
  });
});
