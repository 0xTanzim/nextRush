import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import type { Context, Middleware } from '@nextrush/types';
import { getTenant, type TenantLookupResult, type TenantRef, type TenantRequest } from '../index.js';

export const INVALID_ID = { status: 400, code: 'TENANT_INVALID_IDENTIFIER' };
export const INVALID_CONFIG = { status: 500, code: 'TENANT_CONFIG_INVALID' };
export const INVALID_RECORD = { status: 500, code: 'TENANT_INVALID_RECORD', expose: false };
export const NOT_MOUNTED = { status: 500, code: 'TENANT_NOT_MOUNTED', expose: false };
export const NOT_FOUND = { status: 404, code: 'TENANT_NOT_FOUND' };
export const MASKED = { status: 404, code: 'NOT_FOUND', message: 'Not Found' };

export interface FakeInit {
  readonly method?: string;
  readonly path?: string;
  readonly originalPath?: string;
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly params?: Record<string, string>;
  readonly ip?: string;
  readonly signal?: AbortSignal;
  readonly raw?: unknown;
}

export function fakeReq(init: FakeInit = {}): TenantRequest {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init.headers ?? {})) {
    headers[name.toLowerCase()] = value;
  }
  return {
    method: init.method ?? 'GET',
    path: init.path ?? '/',
    originalPath: init.originalPath,
    url: init.url,
    params: init.params ?? {},
    query: {},
    headers,
    state: {},
    ip: init.ip,
    signal: init.signal,
    raw: init.raw,
    get: (name) => headers[name.toLowerCase()],
  };
}

export function hostReq(host: string, headers: Record<string, string> = {}): TenantRequest {
  return fakeReq({ headers: { host, ...headers } });
}

export function headerReq(id?: string, init: FakeInit = {}): TenantRequest {
  return fakeReq({ ...init, headers: id === undefined ? init.headers : { ...init.headers, 'x-tenant-id': id } });
}

export async function run(mw: Middleware, req: TenantRequest): Promise<number> {
  let reached = 0;
  await mw(req as unknown as Context, () => {
    reached += 1;
    return Promise.resolve();
  });
  return reached;
}

export async function failure(fn: () => unknown): Promise<unknown> {
  try {
    await fn();
  } catch (err) {
    return err;
  }
  return 'did not throw';
}

export function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return 'did not throw';
}

export function ref(value: string, source = 'job'): TenantRef {
  return { source, value };
}

export function ok<T>(tenantId: string, data: T): TenantLookupResult<T> {
  return { status: 'ok', tenantId, data };
}

export function echo(r: TenantRef): TenantLookupResult<{ slug: string }> {
  return ok(r.value, { slug: r.value });
}

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export function tick(ms = 0): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function makeApp() {
  const app = createApp({ router: createRouter() });
  app.use(errorHandler({ logMinStatus: 599 }));
  return app;
}

export function serve(...middleware: Middleware[]) {
  const app = makeApp();
  for (const mw of middleware) app.use(mw);
  const handler = (ctx: Context): void => {
    ctx.json({ tenantId: getTenant(ctx)?.tenantId ?? null });
  };
  app.get('/', handler);
  app.get('/health', handler);
  app.get('/health/deep', handler);
  app.get('/webhooks', handler);
  app.get('/webhooks/stripe', handler);
  app.get('/webhooks-evil', handler);
  app.post('/', handler);
  const fetchHandler = toFetchHandler(app);
  return (url: string, init?: RequestInit) =>
    fetchHandler(new Request(url.startsWith('/') ? `http://localhost${url}` : url, init));
}

export function withTenant(id: string, method = 'GET'): RequestInit {
  return { method, headers: { 'x-tenant-id': id } };
}
