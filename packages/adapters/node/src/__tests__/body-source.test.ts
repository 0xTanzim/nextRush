import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestAbortedError } from '@nextrush/runtime/core';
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

  describe('non-UTF-8 byte decoding reuse', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('reuses cached decoders when decoding alternating non-UTF-8 encodings without losing fidelity', () => {
      const NativeTextDecoder = globalThis.TextDecoder;
      const seen: string[] = [];
      vi.spyOn(globalThis, 'TextDecoder').mockImplementation(function (
        this: TextDecoder,
        label?: string,
        options?: TextDecoderOptions
      ) {
        seen.push(String(label));
        return new NativeTextDecoder(label, options);
      } as unknown as typeof TextDecoder);

      const source = createMockReq();
      const bodySource = new NodeBodySource(source) as unknown as {
        _decodeBytes(buf: Uint8Array, encoding: string): string;
      };
      const latin1Bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
      const utf16Bytes = new Uint8Array([0x68, 0x00, 0x69, 0x00]);

      expect(bodySource._decodeBytes(latin1Bytes, 'latin1')).toBe('café');
      expect(bodySource._decodeBytes(utf16Bytes, 'utf-16le')).toBe('hi');
      expect(bodySource._decodeBytes(latin1Bytes, 'latin1')).toBe('café');
      expect(bodySource._decodeBytes(utf16Bytes, 'utf-16le')).toBe('hi');

      expect(seen.filter((l) => l === 'latin1')).toHaveLength(1);
      expect(seen.filter((l) => l === 'utf-16le')).toHaveLength(1);
    });
  });
});

