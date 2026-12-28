import { Controller, Ctx, Post } from '@nextrush/class';
import type { Context } from '@nextrush/core';
import { describe, expect, it } from 'vitest';
import { createTestModule } from '../index.js';

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('TestModuleRef.request() streaming ReadableStream body support', () => {
  it('delivers full streamed bytes on Node without throwing RequestInit duplex TypeError', async () => {
    @Controller('/upload')
    class UploadController {
      @Post('/')
      async receive(@Ctx() ctx: Context) {
        const bytes = await ctx.bodySource.buffer();
        return {
          length: bytes.byteLength,
          text: new TextDecoder().decode(bytes),
        };
      }
    }

    const ref = await createTestModule({
      controllers: [UploadController],
    }).compile();

    try {
      const body = streamFromChunks(['hello-', 'streamed-', 'world!']);
      const res = await ref.request<{ length: number; text: string }>('POST', '/upload', body, {
        headers: { 'content-type': 'text/plain' },
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        length: 21,
        text: 'hello-streamed-world!',
      });
    } finally {
      await ref.close();
    }
  });

  it('delivers a streamed JSON payload through bodyParser: true', async () => {
    @Controller('/json-stream')
    class JsonStreamController {
      @Post('/')
      receive(@Ctx() ctx: Context) {
        return { parsed: ctx.body };
      }
    }

    const ref = await createTestModule({
      controllers: [JsonStreamController],
      bodyParser: true,
    }).compile();

    try {
      const body = streamFromChunks(['{"name":"', 'nextrush",', '"stream":true}']);
      const res = await ref.request<{ parsed: { name: string; stream: boolean } }>(
        'POST',
        '/json-stream',
        body,
        { headers: { 'content-type': 'application/json' } }
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        parsed: { name: 'nextrush', stream: true },
      });
    } finally {
      await ref.close();
    }
  });
});
