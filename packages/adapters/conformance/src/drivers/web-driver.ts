/* eslint-disable nextrush/no-runtime-identity-capability -- conformance test driver selects the adapter under test by runtime; not a capability decision */
/**
 * Web-adapter conformance drivers (Bun, Deno, Edge).
 *
 * @remarks
 * Bun/Deno/Edge all produce a Web `Response` from a real handler built over an
 * `Application`. They share one factory; only the handler-construction and the
 * per-runtime "extra" invocation argument differ. Driving the real handler (not
 * just the `Context`) is deliberate — the F-02 header-drop bug lived in the
 * adapter's not-responded finalize path, not in the context.
 *
 * The Web `serve()` entry points need `Bun.serve`/`Deno.serve` globals, so they
 * are NOT exercised here (covered by each adapter's own `adapter.test.ts`); the
 * handler path is the runtime-neutral seam that runs under Node/vitest.
 *
 * @packageDocumentation
 */

import { createHandler as createBunHandler } from '@nextrush/adapter-bun';
import { createHandler as createDenoHandler } from '@nextrush/adapter-deno';
import { createFetchHandler } from '@nextrush/adapter-edge';
import { type Application, createApp } from '@nextrush/core';
import { capabilitiesFor } from '@nextrush/runtime';
import { buildConformanceApp } from './app-shape';
import type { Configure, ConformanceDriver, DispatchInit, DispatchResult } from './types';

/**
 * Builds a Web `Response` from an app + request for one specific adapter.
 *
 * The union mirrors the adapters' own handler contract: a dispatch that settles
 * synchronously is answered with a bare `Response` (the synchronous dispatch fast
 * path), so every call site must adopt the result rather than assume a promise.
 */
type WebInvoke = (
  app: Application,
  request: Request,
  options: { timeout?: number },
  directIp: string
) => Response | Promise<Response>;

/** Normalize a Web `Response` (already produced by the adapter) into a result. */
async function toResult(response: Response): Promise<DispatchResult> {
  const bodyText = await response.text();
  return {
    status: response.status,
    header: (name) => response.headers.get(name) ?? undefined,
    setCookies: () => response.headers.getSetCookie(),
    text: () => bodyText,
  };
}

/** Build wire headers from a dispatch spec, appending duplicate fields. */
function toHeaders(headers: DispatchInit['headers']): Headers | undefined {
  if (headers === undefined) return undefined;
  const built = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const entry of value) built.append(name, entry);
    } else {
      built.append(name, value);
    }
  }
  return built;
}

/** Assemble a request URL + init from the dispatch spec. */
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

/** Create a conformance driver for a Web adapter. */
function createWebDriver(
  name: string,
  invoke: WebInvoke,
  honorsCloudflareIp: boolean,
  simulatedRuntime: 'bun' | 'deno' | 'edge'
): ConformanceDriver {
  return {
    name,
    // The factory invokes the adapter's handler function directly from this test
    // process, which is always Node/vitest even when the adapter being simulated
    // runs on Bun, Deno, or an edge isolate. Nothing about the transport is
    // therefore observable here — see `../scenario.ts`.
    transport: 'in-process',
    runtimeFidelity: 'simulated',
    handlerTimeout504: true,
    teardownOnShutdown: name !== 'edge', // edge has no teardown seam (F-14)
    transportAbortFiresSignal: true,
    honorsCloudflareIp,
    honorsPostHandlerHeaderWrite: true,
    // The response is recorded and materialised after the chain unwinds, so a
    // header written after `await next()` still reaches the client.
    // The capability of the platform being simulated, not of this Node process —
    // a simulated driver must not claim Node's answer for a Bun adapter.
    rawRequestTarget: capabilitiesFor(simulatedRuntime).rawRequestTarget,

    async dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult> {
      const app = buildConformanceApp(init);
      configure(app);
      // Boot extensions before building the handler so setup() runs first and
      // extension-registered middleware is included (edge boots lazily itself,
      // but ready() is idempotent). Skipped for a `beforeBoot` dispatch, where
      // the handler being built is the thing under test.
      if (init?.beforeBoot !== true) await app.ready();
      const response = await invoke(
        app,
        buildRequest(init),
        init?.timeout !== undefined ? { timeout: init.timeout } : {},
        init?.directIp ?? ''
      );
      return toResult(response);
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
  const handler = createBunHandler(app, options);
  // Bun's fetch handler receives the full `Bun.Server` as its 2nd argument, but
  // the runner only calls `server.requestIP(request)`. A minimal stub is enough
  // for the conformance path; erase the Bun-specific server type at this seam.
  const serverStub = { requestIP: () => ({ address: ip, family: 'IPv4', port: 0 }) };
  return (handler as unknown as (r: Request, s: unknown) => Promise<Response>)(request, serverStub);
}, false, 'bun');

export const denoDriver: ConformanceDriver = createWebDriver('deno', (app, request, options, ip) => {
  const handler = createDenoHandler(app, options);
  return handler(request, { remoteAddr: { hostname: ip, port: 0 } });
}, false, 'deno');

export const edgeDriver: ConformanceDriver = createWebDriver('edge', async (app, request, options) => {
  const handler = createFetchHandler(app, options);
  return handler(request);
}, true, 'edge');
