import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { RequestAbortedError } from '@nextrush/runtime';
import { NodeBodySource } from '../body-source';

function createMockReq(
  body: string | Buffer = '',
  headers: Record<string, string> = {}
): IncomingMessage {
  const readable = new Readable({ read() {} });
  const req = readable as unknown as IncomingMessage;
  req.headers = headers;

  setImmediate(() => {
    if (body.length > 0) {
      readable.push(Buffer.from(body));
    }
    readable.push(null);
  });

  return req;
}

describe('NodeBodySource', () => {
  describe('Streaming body size enforcement', () => {
    it('F-10: a premature close (client abort mid-body) rejects with a typed RequestAbortedError', async () => {
      const readable = new Readable({ read() {} });
      const req = readable as unknown as IncomingMessage;
      req.headers = { 'content-type': 'text/plain' };
      const source = new NodeBodySource(req);

      setImmediate(() => {
        readable.push(Buffer.from('partial'));
        readable.emit('close');
      });

      await expect(source.buffer()).rejects.toBeInstanceOf(RequestAbortedError);
    });

    it('RFC-047: a deferred read on an already-dead request settles instead of hanging', async () => {
      const readable = new Readable({ read() {} });
      const req = readable as unknown as IncomingMessage;
      req.headers = { 'content-type': 'application/json' };
      readable.push(Buffer.from('{"a":1}'));
      readable.destroy();

      const source = new NodeBodySource(req);

      await expect(source.buffer()).rejects.toBeInstanceOf(RequestAbortedError);
    });

    it('copies emitted Uint8Array and ArrayBuffer chunks so later mutations do not corrupt body bytes', async () => {
      const readable = new Readable({ objectMode: true, read() {} });
      const req = readable as unknown as IncomingMessage;
      req.headers = { 'content-type': 'text/plain' };
      const source = new NodeBodySource(req);

      const u8 = new Uint8Array([0x41, 0x41, 0x41, 0x41]);
      const ab = new ArrayBuffer(4);
      new Uint8Array(ab).fill(0x43);
      setImmediate(() => {
        readable.push(u8);
        readable.push(ab);
        setImmediate(() => {
          u8.fill(0x42);
          new Uint8Array(ab).fill(0x44);
          readable.push(null);
        });
      });

      const result = await source.buffer();
      expect(Buffer.from(result).toString('utf8')).toBe('AAAACCCC');
    });
  });
});

