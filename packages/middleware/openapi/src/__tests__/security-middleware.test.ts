import { classifyStageEffects } from '@nextrush/shared/executor';
import {
  CURRENT_IR_SCHEMA_VERSION,
  ROUTE_METADATA,
  StageEffects,
  type Context,
  type Middleware,
  type RouteEntry,
  type RouteMetaMarker,
} from '@nextrush/types';
import { GET_RESPONSE_HEADER_KEY } from '@nextrush/types/symbols';
import { describe, expect, it, vi } from 'vitest';
import { mountOpenApi, openapi } from '../middleware.js';

function makeContext(options: {
  path: string;
  method?: string;
  reqHeaders?: Record<string, string>;
  initialResHeaders?: Record<string, string>;
}) {
  const resHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.initialResHeaders ?? {})) {
    resHeaders[k.toLowerCase()] = v;
  }
  let status = 200;
  let sendCalls = 0;
  let lastSent: unknown = Symbol('unsent');
  let htmlBody: string | undefined;

  const ctx = {
    method: options.method ?? 'GET',
    path: options.path,
    headers: options.reqHeaders ?? {},
    state: {} as Record<string, unknown>,
    get status() {
      return status;
    },
    set status(code: number) {
      status = code;
    },
    get: (name: string) => options.reqHeaders?.[name.toLowerCase()],
    set: (name: string, value: string | number | string[]) => {
      resHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    },
    [GET_RESPONSE_HEADER_KEY]: (name: string) => resHeaders[name.toLowerCase()],
    send: (payload: unknown, overrideStatus?: number) => {
      if (overrideStatus !== undefined) status = overrideStatus;
      sendCalls += 1;
      lastSent = payload;
    },
    html: (markup: string, overrideStatus?: number) => {
      if (overrideStatus !== undefined) status = overrideStatus;
      htmlBody = markup;
    },
    get _resHeaders() {
      return resHeaders;
    },
    get _sendCalls() {
      return sendCalls;
    },
    get _lastSent() {
      return lastSent;
    },
    get _htmlBody() {
      return htmlBody;
    },
  };
  return ctx;
}

describe('openapi middleware security hardening', () => {
  it('does not overwrite an existing Content-Security-Policy header on the docs route', async () => {
    const existingCsp = "default-src 'none'; frame-ancestors 'none'";
    const mw = openapi({
      router: { compileRoutes: () => [] },
      getNonce: () => 'validNonce123',
    });

    const ctx = makeContext({
      path: '/docs',
      initialResHeaders: { 'content-security-policy': existingCsp },
    });
    await mw(ctx as unknown as Context, async () => undefined);

    expect(ctx._htmlBody).toContain('nonce="validNonce123"');
    expect(ctx._resHeaders['content-security-policy']).toBe(existingCsp);
  });

  it('sets nonce-scoped Content-Security-Policy when no CSP header exists on docs route', async () => {
    const mw = openapi({
      router: { compileRoutes: () => [] },
      getNonce: () => 'validNonce123',
    });

    const ctx = makeContext({ path: '/docs' });
    await mw(ctx as unknown as Context, async () => undefined);

    expect(ctx._resHeaders['content-security-policy']).toContain("'nonce-validNonce123'");
  });

  it('commits 304 and HEAD spec responses via ctx.send(null)', async () => {
    const mw = openapi({
      router: { compileRoutes: () => [] },
    });

    const getCtx = makeContext({ path: '/openapi.json', method: 'GET' });
    await mw(getCtx as unknown as Context, async () => undefined);
    const etag = getCtx._resHeaders['etag'];
    expect(etag).toBeDefined();

    const notModifiedCtx = makeContext({
      path: '/openapi.json',
      method: 'GET',
      reqHeaders: { 'if-none-match': etag! },
    });
    await mw(notModifiedCtx as unknown as Context, async () => undefined);
    expect(notModifiedCtx.status).toBe(304);
    expect(notModifiedCtx._sendCalls).toBe(1);
    expect(notModifiedCtx._lastSent).toBeNull();

    const headCtx = makeContext({ path: '/openapi.json', method: 'HEAD' });
    await mw(headCtx as unknown as Context, async () => undefined);
    expect(headCtx.status).toBe(200);
    expect(headCtx._sendCalls).toBe(1);
    expect(headCtx._lastSent).toBeNull();
  });

  it('attaches explicit authPolicy metadata and StageEffects on mountOpenApi routes', () => {
    const registeredDefault: { path: string; entries: RouteEntry[] }[] = [];
    const makeFakeApp = (out: { path: string; entries: RouteEntry[] }[]) => ({
      get: vi.fn((path: string, ...entries: RouteEntry[]) => {
        out.push({ path, entries });
      }),
      compile: () => ({
        ir: {
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
          routes: [],
          fallbackStages: [],
          hasTelemetry: false,
          isProduction: false,
          strict: false,
          caseSensitive: false,
        },
      }),
    });

    mountOpenApi(makeFakeApp(registeredDefault));
    expect(registeredDefault.map((r) => r.path)).toEqual(['/openapi.json', '/docs']);
    for (const route of registeredDefault) {
      const marker = route.entries[0] as RouteMetaMarker;
      expect(marker[ROUTE_METADATA]).toMatchObject({
        visibility: 'internal',
        authPolicy: 'public',
      });
      const handler = route.entries[1] as Middleware;
      expect(classifyStageEffects(handler) & StageEffects.HARDENS_HTTP).toBe(
        StageEffects.HARDENS_HTTP
      );
    }

    const registeredAuthed: { path: string; entries: RouteEntry[] }[] = [];
    mountOpenApi(makeFakeApp(registeredAuthed), { authPolicy: 'authenticated' });
    for (const route of registeredAuthed) {
      const marker = route.entries[0] as RouteMetaMarker;
      expect(marker[ROUTE_METADATA]).toMatchObject({
        visibility: 'internal',
        authPolicy: 'authenticated',
      });
    }
  });
});
