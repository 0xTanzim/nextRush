import { createLambdaHandler, type LambdaEvent, type LambdaResult } from '@nextrush/adapter-serverless';
import { createApp } from '@nextrush/core';
import { buildConformanceApp } from './app-shape';
import type { Configure, ConformanceDriver, DispatchInit, DispatchResult } from './types';

function toEvent(init?: DispatchInit): LambdaEvent {
  const [rawPath = '/', rawQueryString = ''] = (init?.path ?? '/').split('?');
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init?.headers ?? {})) {
    headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  const event: LambdaEvent = {
    version: '2.0',
    rawPath,
    rawQueryString,
    requestContext: { http: { method: init?.method ?? 'GET', sourceIp: init?.directIp } },
    headers,
    isBase64Encoded: false,
  };
  if (init?.body !== undefined) event.body = init.body;
  return event;
}

function toResult(result: LambdaResult): DispatchResult {
  // v2FromResponse lower-cases header names; the v2 result carries Set-Cookie
  // via `cookies`.
  const headers = result.headers;
  const cookies = 'cookies' in result && Array.isArray(result.cookies) ? result.cookies : [];
  return {
    status: result.statusCode,
    header: (name) => headers[name.toLowerCase()] ?? headers[name],
    setCookies: () => cookies,
    text: () => result.body,
  };
}

export const serverlessDriver: ConformanceDriver = {
  name: 'serverless',
  transport: 'in-process',
  runtimeFidelity: 'simulated',
  handlerTimeout504: true,
  teardownOnShutdown: false,
  transportAbortFiresSignal: false,
  honorsCloudflareIp: false,
  honorsPostHandlerHeaderWrite: true,
  platformCountsAsProxyHop: true,
  // `toEvent` builds the Request from `rawPath` through `URL`, so a dot segment
  // is resolved there and the handler never sees the raw target.
  rawRequestTarget: false,

  async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
    const app = buildConformanceApp(init);
    configure(app);
    // Idempotent when the caller already booted, and skipped for a `beforeBoot`
    // dispatch where the handler must boot the application itself.
    if (init?.beforeBoot !== true) await app.ready();
    const handler = createLambdaHandler(
      app,
      init?.timeout !== undefined ? { timeout: init.timeout } : undefined
    );
    const result = await handler(toEvent(init));
    return toResult(result);
  },

  abortFiresSignal(): Promise<boolean> {
    // A buffered event has no mid-request transport to abort; cancellation is
    // proven by timeoutResult().
    return Promise.resolve(false);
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
    await app.ready();
    const handler = createLambdaHandler(app, { timeout: 10 });
    const result = await handler(toEvent({ path: '/' }));
    return { status: result.statusCode, signalFired };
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
    await app.ready();
    const handler = createLambdaHandler(app, { timeout: 10 });
    const result = await handler(toEvent({ path: '/' }));
    return { status: result.statusCode, body: JSON.parse(result.body) as unknown };
  },
};
