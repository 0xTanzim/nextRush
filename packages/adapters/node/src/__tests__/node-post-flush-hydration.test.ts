import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { GET_RESPONSE_HEADER_KEY, OUTGOING_RESPONSE } from '@nextrush/http-codec/symbols';
import { NodeContext } from '../context';

function makeNodeContext(): NodeContext {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'GET';
  req.url = '/ok';
  const res = new ServerResponse(req);
  return new NodeContext(req, res);
}

describe('NodeContext post-flush record hydration', () => {
  it('preserves responded=true, content-type, and body when _ensureRecord() runs after flush', () => {
    const ctx = makeNodeContext();
    ctx.json({ ok: true });
    expect(ctx.responded).toBe(true);

    ctx.flushResponse();

    const record = ctx as unknown as Record<symbol, unknown>;
    const getHeader = record[GET_RESPONSE_HEADER_KEY] as (
      field: string
    ) => string | number | string[] | undefined;
    const outgoing = record[OUTGOING_RESPONSE] as {
      committed: boolean;
      contentType?: string;
      body: unknown;
    };

    expect(getHeader.call(ctx, 'content-type')).toBe('application/json');
    expect(ctx.responded).toBe(true);
    expect(outgoing.committed).toBe(true);
    expect(outgoing.contentType).toBe('application/json');
    expect(outgoing.body).toBe('{"ok":true}');
  });

  it('returns content-type from GET_RESPONSE_HEADER_KEY after flush before _ensureRecord()', () => {
    const ctx = makeNodeContext();
    ctx.json({ ok: true });
    ctx.flushResponse();

    const record = ctx as unknown as Record<symbol, unknown>;
    const getHeader = record[GET_RESPONSE_HEADER_KEY] as (
      field: string
    ) => string | number | string[] | undefined;
    expect(getHeader.call(ctx, 'content-type')).toBe('application/json');
    expect(ctx.responded).toBe(true);
  });
});
