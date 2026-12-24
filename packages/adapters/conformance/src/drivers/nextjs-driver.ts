import { handle } from '@nextrush/adapter-nextjs';
import { createApp } from '@nextrush/core';
import { buildConformanceApp } from './app-shape';
import { toHeaders, toResult } from './_shared';
import type { Configure, ConformanceDriver, DispatchInit, DispatchResult } from './types';

const BASE_URL = 'http://127.0.0.1';

function toRequest(init?: DispatchInit): Request {
  const method = (init?.method ?? 'GET').toUpperCase();
  const hasBody = init?.body !== undefined && method !== 'GET' && method !== 'HEAD';
  return new Request(new URL(init?.path ?? '/', BASE_URL), {
    method,
    headers: toHeaders(init?.headers),
    ...(hasBody ? { body: init.body } : {}),
  });
}

export const nextjsDriver: ConformanceDriver = {
  name: 'nextjs',
  transport: 'in-process',
  runtimeFidelity: 'simulated',
  handlerTimeout504: true,
  teardownOnShutdown: false,
  transportAbortFiresSignal: true,
  honorsCloudflareIp: false,
  honorsPostHandlerHeaderWrite: true,
  supportsQuery: false,
  // `toRequest` builds through `URL`, which resolves a dot segment before the
  // handler can see the raw target.
  rawRequestTarget: false,

  async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
    const app = buildConformanceApp(init);
    configure(app);
    const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(
      app,
      init?.timeout !== undefined ? { timeout: init.timeout } : undefined
    );
    const methods = { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } as const;
    const method = (init?.method ?? 'GET').toUpperCase() as keyof typeof methods;
    const handler = methods[method];
    const response = await handler(toRequest(init), { params: Promise.resolve({}) });
    const bodyText = await response.text();
    return toResult(response, bodyText);
  },

  async abortFiresSignal(): Promise<boolean> {
    let fired = false;
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          fired = true;
          resolve();
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            fired = true;
            resolve();
          },
          { once: true },
        );
      });
    });
    const { GET } = handle(app);
    const controller = new AbortController();
    const request = new Request(new URL('/', BASE_URL), { signal: controller.signal });
    const pending = GET(request, { params: Promise.resolve({}) }).catch(() => undefined);
    setTimeout(() => {
      controller.abort();
    }, 10);
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return fired;
  },

  async timeoutResult(): Promise<{ status: number; signalFired: boolean }> {
    let signalFired = false;
    const app = createApp();
    app.use(async (ctx) => {
      const signal = ctx.signal;
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            signalFired = true;
            resolve();
          },
          { once: true },
        );
      });
    });
    const { GET } = handle(app, { timeout: 10 });
    const response = await GET(new Request(new URL('/', BASE_URL)), { params: Promise.resolve({}) });
    return { status: response.status, signalFired };
  },

  async committedResponseOutlivesTimeout(): Promise<{ status: number; body: unknown }> {
    const app = createApp();
    app.use(async (ctx) => {
      // Commit after a microtask so the adapter arms its timer: the harder
      // case is a response committed while that timer is already running.
      await Promise.resolve();
      ctx.json({ ok: true });
      // Outlives the timeout below, so the timer fires with the response
      // already committed.
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    });
    const { GET } = handle(app, { timeout: 10 });
    const response = await GET(new Request(new URL('/', BASE_URL)), { params: Promise.resolve({}) });
    return { status: response.status, body: await response.json() };
  },
};
