/* eslint-disable nextrush/no-runtime-identity-capability -- conformance test driver selects the adapter under test by runtime; not a capability decision */

import { createHandler as createBunHandler } from '@nextrush/adapter-bun';
import { createHandler as createDenoHandler } from '@nextrush/adapter-deno';
import { createFetchHandler } from '@nextrush/adapter-edge';
import { type Application, createApp } from '@nextrush/core';
import { capabilitiesFor } from '@nextrush/runtime/core';
import type { PlatformId } from '@nextrush/types';
import { buildConformanceApp } from './app-shape';
import { toHeaders, toResult } from './_shared';
import type { Configure, ConformanceDriver, DispatchInit, DispatchResult } from './types';

// A synchronously-settled dispatch answers with a bare `Response`, so every call
// site must adopt the result rather than assume a promise.
type WebInvoke = (
  app: Application,
  request: Request,
  options: { timeout?: number; platform?: PlatformId },
  directIp: string
) => Response | Promise<Response>;

function buildRequest(init: DispatchInit | undefined, signal?: AbortSignal): Request {
  const path = init?.path ?? '/';
  const requestInit: RequestInit = {
    method: init?.method ?? 'GET',
    headers: toHeaders(init?.headers),
  };
  if (init?.body !== undefined) requestInit.body = init.body;
  if (signal) requestInit.signal = signal;
  return new Request(`http://localhost${path}`, requestInit);
}

function createWebDriver(
  name: string,
  invoke: WebInvoke,
  honorsCloudflareIp: boolean,
  simulatedRuntime: 'bun' | 'deno' | 'edge'
): ConformanceDriver {
  return {
    name,
    // The factory calls the handler in this Node/vitest process, so no transport
    // behaviour is observable — see `../scenario.ts`.
    transport: 'in-process',
    runtimeFidelity: 'simulated',
    handlerTimeout504: true,
    teardownOnShutdown: name !== 'edge',
    transportAbortFiresSignal: true,
    honorsCloudflareIp,
    honorsPostHandlerHeaderWrite: true,
    // The platform being simulated, not this Node process: a simulated driver must
    // not claim Node's answer for a Bun adapter.
    rawRequestTarget: capabilitiesFor(simulatedRuntime).rawRequestTarget,

    async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
      const app = buildConformanceApp(init);
      configure(app);
      // Boot before building the handler so setup() runs first and
      // extension-registered middleware is included; skipped for a `beforeBoot`
      // dispatch, where the handler being built is the thing under test.
      if (init?.beforeBoot !== true) await app.ready();
      const invokeOptions: { timeout?: number; platform?: PlatformId } = {};
      if (init?.timeout !== undefined) invokeOptions.timeout = init.timeout;
      if (init?.platform !== undefined) invokeOptions.platform = init.platform;
      const response = await invoke(
        app,
        buildRequest(init),
        invokeOptions,
        init?.directIp ?? ''
      );
      return toResult(response, await response.text());
    },

    async abortFiresSignal(): Promise<boolean> {
      let fired = false;
      const controller = new AbortController();
      const app = createApp();
      app.use(async (ctx) => {
        const signal = ctx.signal;
        if (signal.aborted) {
          fired = true;
          return;
        }
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              fired = true;
              resolve();
            },
            { once: true }
          );
        });
      });
      await app.ready();
      const request = buildRequest({ path: '/' }, controller.signal);
      const pending = Promise.resolve(invoke(app, request, {}, ''));
      setTimeout(() => {
        controller.abort();
      }, 5);
      await pending.catch(() => undefined);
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
            { once: true }
          );
        });
      });
      await app.ready();
      const response = await invoke(app, buildRequest({ path: '/' }), { timeout: 10 }, '127.0.0.1');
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
      await app.ready();
      const response = await invoke(app, buildRequest({ path: '/' }), { timeout: 10 }, '');
      return { status: response.status, body: await response.json() };
    },
  };
}

export const bunDriver: ConformanceDriver = createWebDriver('bun', (app, request, options, ip) => {
  const handler = createBunHandler(app, options.timeout !== undefined ? { timeout: options.timeout } : {});
  // Bun's fetch handler receives the full `Bun.Server` as its 2nd argument, but
  // the runner only calls `server.requestIP(request)`; a minimal stub is enough,
  // and the Bun-specific server type is erased at this seam.
  const serverStub = { requestIP: () => ({ address: ip, family: 'IPv4', port: 0 }) };
  return (handler as unknown as (r: Request, s: unknown) => Promise<Response>)(request, serverStub);
}, false, 'bun');

export const denoDriver: ConformanceDriver = createWebDriver('deno', (app, request, options, ip) => {
  const handler = createDenoHandler(app, options.timeout !== undefined ? { timeout: options.timeout } : {});
  return handler(request, { remoteAddr: { hostname: ip, port: 0 } });
}, false, 'deno');

export const edgeDriver: ConformanceDriver = createWebDriver('edge', async (app, request, options) => {
  const handler = createFetchHandler(app, options);
  return handler(request);
}, true, 'edge');
