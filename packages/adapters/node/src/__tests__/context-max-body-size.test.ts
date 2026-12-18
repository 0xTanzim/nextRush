import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { NodeBodySource } from '../body-source';
import { createNodeContext } from '../context';

const MAX = 64;
const PARSER_LIMIT = 1024 * 1024;

function makePair(headers: Record<string, string>): {
  req: IncomingMessage;
  res: ServerResponse;
} {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = 'POST';
  req.url = '/upload';
  req.headers = headers;
  const res = new ServerResponse(req);
  return { req, res };
}

interface FastReader {
  _readTextFastWithin: (
    limit: number,
    transform: (text: string) => string,
    onReadError: (err: unknown) => never
  ) => Promise<string> | undefined;
}

function feed(req: IncomingMessage, chunks: string[]): void {
  for (const chunk of chunks) req.push(Buffer.from(chunk, 'utf8'));
  req.push(null);
}

function rejectMapped(err: unknown): never {
  throw err;
}

describe('NodeContext threads maxBodySize into every body read', () => {
  it('constructs the body source with the configured ceiling', () => {
    const { req, res } = makePair({ 'content-type': 'text/plain' });
    const ctx = createNodeContext(req, res, { maxBodySize: MAX });

    const source = ctx.bodySource as NodeBodySource;
    expect(source).toBeInstanceOf(NodeBodySource);
    expect((source as unknown as { _limit: number })._limit).toBe(MAX);
  });

  it('keeps the reader default when no ceiling is configured', async () => {
    const { req, res } = makePair({ 'content-length': '10' });
    feed(req, ['0123456789']);
    const ctx = createNodeContext(req, res);

    expect((ctx.bodySource as unknown as { _limit: number })._limit).toBe(1024 * 1024);
  });

  it('rejects a declared body above the ceiling through the fast read', async () => {
    const { req, res } = makePair({ 'content-length': '500', 'content-type': 'application/json' });
    const ctx = createNodeContext(req, res, { maxBodySize: MAX });

    await expect(
      (ctx as unknown as FastReader)._readTextFastWithin(PARSER_LIMIT, (text) => text, rejectMapped)
    ).rejects.toMatchObject({ name: 'BodyTooLargeError', limit: MAX });
  });

  it('honours a parser limit stricter than the ceiling', async () => {
    const { req, res } = makePair({ 'content-length': '500', 'content-type': 'application/json' });
    const ctx = createNodeContext(req, res, { maxBodySize: 4096 });

    await expect(
      (ctx as unknown as FastReader)._readTextFastWithin(100, (text) => text, rejectMapped)
    ).rejects.toMatchObject({ name: 'BodyTooLargeError', limit: 100 });
  });

  it('reads a body inside both limits through the fast read', async () => {
    const { req, res } = makePair({ 'content-length': '9', 'content-type': 'application/json' });
    feed(req, ['{"ok":1}']);
    const ctx = createNodeContext(req, res, { maxBodySize: 4096 });

    await expect(
      (ctx as unknown as FastReader)._readTextFastWithin(PARSER_LIMIT, (text) => text, rejectMapped)
    ).resolves.toBe('{"ok":1}');
  });

  it('aborts the streaming fast read once the ceiling is crossed', async () => {
    const { req, res } = makePair({ 'content-length': '200', 'content-type': 'application/json' });
    const ctx = createNodeContext(req, res, { maxBodySize: MAX });

    const read = (ctx as unknown as FastReader)._readTextFastWithin(
      PARSER_LIMIT,
      (text) => text,
      rejectMapped
    );
    feed(req, ['x'.repeat(100), 'x'.repeat(100)]);

    await expect(read).rejects.toMatchObject({ name: 'BodyTooLargeError', limit: MAX });
  });
});
