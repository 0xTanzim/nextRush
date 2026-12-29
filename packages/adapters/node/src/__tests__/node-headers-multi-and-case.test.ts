import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ResponseState } from '@nextrush/runtime/core';
import { NodeContext } from '../context';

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
});
