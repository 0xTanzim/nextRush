import { appFetch } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { observe } from '../index';

describe('/_nextrush/logs/stream SSE abort cleanup', () => {
  it('closes the stream controller cleanly when ctx.signal aborts mid-stream', async () => {
    const obs = observe({ service: 'sse-abort-mid', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const controller = new AbortController();
      const res = await appFetch(app, 
        new Request('http://localhost/_nextrush/logs/stream', {
          signal: controller.signal,
        }),
      );
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();

      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(new TextDecoder().decode(first.value)).toContain(': connected');

      controller.abort();

      const afterAbort = await Promise.race([
        reader.read(),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 200)),
      ]);
      expect(afterAbort).toEqual({ done: true, value: undefined });
    } finally {
      await app.close();
    }
  });

  it('closes the stream controller cleanly when entering with an already-aborted ctx.signal', async () => {
    const obs = observe({ service: 'sse-abort-pre', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const controller = new AbortController();
      controller.abort();
      const req = new Request('http://localhost/_nextrush/logs/stream', {
        signal: controller.signal,
      });
      const res = await appFetch(app, req);
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();

      const first = await reader.read();
      expect(first.done).toBe(false);

      const next = await Promise.race([
        reader.read(),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 200)),
      ]);
      expect(next).toEqual({ done: true, value: undefined });
    } finally {
      await app.close();
    }
  });
});
