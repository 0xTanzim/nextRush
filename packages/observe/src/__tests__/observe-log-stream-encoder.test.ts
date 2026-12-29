import { appFetch } from './_test-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { observe } from '../index';

describe('observe /_nextrush/logs/stream encoder reuse', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not construct a new TextEncoder on every SSE log stream connection', async () => {
    const NativeTextEncoder = globalThis.TextEncoder;
    const obs = observe({ service: 'log-stream-encoder', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    const callStacks: string[] = [];
    vi.spyOn(globalThis, 'TextEncoder').mockImplementation(function () {
      callStacks.push(new Error('TextEncoder stack').stack ?? '');
      return new NativeTextEncoder();
    } as unknown as typeof TextEncoder);

    const res1 = await appFetch(app, new Request('http://localhost/_nextrush/logs/stream'));
    expect(res1.status).toBe(200);
    const reader1 = res1.body!.getReader();
    const firstChunk = new TextDecoder().decode((await reader1.read()).value);
    expect(firstChunk).toBe(': connected\n\n');
    await reader1.cancel();

    const res2 = await appFetch(app, new Request('http://localhost/_nextrush/logs/stream'));
    expect(res2.status).toBe(200);
    const reader2 = res2.body!.getReader();
    const secondChunk = new TextDecoder().decode((await reader2.read()).value);
    expect(secondChunk).toBe(': connected\n\n');
    await reader2.cancel();

    const fromObserveEndpoints = callStacks.filter((s) => s.includes('observe-endpoints'));
    expect(fromObserveEndpoints).toEqual([]);
    await app.close();
  });

  it('releases the log stream client slot when ctx.signal aborts abruptly', async () => {
    const obs = observe({ service: 'log-stream-abort', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      for (let i = 0; i < 6; i++) {
        const controller = new AbortController();
        const res = await appFetch(app, 
          new Request('http://localhost/_nextrush/logs/stream', {
            signal: controller.signal,
          }),
        );
        expect(res.status, `connection ${i}`).toBe(200);
        controller.abort();
      }
    } finally {
      await app.close();
    }
  });
});
