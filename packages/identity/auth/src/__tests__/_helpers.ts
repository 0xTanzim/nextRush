import type { Context, Middleware, Next } from '@nextrush/types';

export async function runMiddleware(mw: Middleware, ctx: Context, next: Next): Promise<void> {
  await mw(ctx, next);
}

export async function catchMiddlewareError(
  mw: Middleware,
  ctx: Context,
  next: Next
): Promise<unknown> {
  try {
    await mw(ctx, next);
    return undefined;
  } catch (err) {
    return err;
  }
}

export function createMockContext(overrides: Partial<Context> = {}): Context {
  const headers: Record<string, string | string[] | undefined> = {};
  if (overrides.headers) {
    for (const [key, value] of Object.entries(overrides.headers)) {
      headers[key.toLowerCase()] = value;
    }
  }
  const responseHeaders: Record<string, string | number | string[]> = {};
  const state: Record<string | symbol, unknown> = overrides.state ?? {};
  const controller = new AbortController();

  const ctx = {
    method: overrides.method ?? 'GET',
    url: overrides.url ?? 'http://localhost/resource',
    path: overrides.path ?? '/resource',
    query: overrides.query ?? {},
    headers,
    ip: overrides.ip ?? '127.0.0.1',
    body: overrides.body,
    params: overrides.params ?? {},
    status: overrides.status ?? 200,
    responded: false,
    state,
    signal: overrides.signal ?? controller.signal,
    runtime: 'node',
    platform: undefined,
    raw: overrides.raw ?? {},
    cookies: {} as Context['cookies'],
    bodySource: {} as Context['bodySource'],
    async readBody<T = unknown>(): Promise<T> {
      return this.body as T;
    },
    json(): void {},
    send(): void {},
    html(): void {},
    redirect(): void {},
    throw(status: number, message?: string): never {
      throw Object.assign(new Error(message ?? `HTTP ${String(status)}`), { status });
    },
    assert(condition: unknown, status: number, message?: string): asserts condition {
      if (!condition) {
        throw Object.assign(new Error(message ?? `HTTP ${String(status)}`), { status });
      }
    },
    set(field: string, value: string | number | string[]): void {
      responseHeaders[field.toLowerCase()] = value;
    },
    get(field: string): string | undefined {
      const value = headers[field.toLowerCase()];
      if (typeof value === 'string') return value;
      if (Array.isArray(value)) return value[0];
      return undefined;
    },
    async next(): Promise<void> {},
    async sendStream(): Promise<void> {},
  };

  return ctx as unknown as Context;
}
