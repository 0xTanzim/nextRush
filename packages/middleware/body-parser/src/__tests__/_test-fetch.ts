import type { Application } from '@nextrush/core';
import type { BodySource, Context, HttpMethod, ResponseBody, ResponseOptions } from '@nextrush/types';

function makeBodyTooLargeError(limit: number): Error {
  const err = new Error(`Body exceeds ${String(limit)} byte limit`);
  err.name = 'BodyTooLargeError';
  return err;
}

function makeWebRequestBodySource(request: Request): BodySource {
  let consumed = false;
  let cached: Uint8Array | undefined;
  const rawCl = request.headers.get('content-length');
  const contentLength =
    rawCl !== null && /^[0-9]+$/.test(rawCl) && Number.isSafeInteger(Number(rawCl))
      ? Number(rawCl)
      : undefined;
  const contentType = request.headers.get('content-type') ?? undefined;

  async function readBytes(limit?: number): Promise<Uint8Array> {
    if (cached !== undefined) {
      if (limit !== undefined && cached.byteLength > limit) {
        throw makeBodyTooLargeError(limit);
      }
      return cached;
    }
    if (consumed) {
      const err = new Error('Request body has already been consumed');
      err.name = 'BodyConsumedError';
      throw err;
    }
    consumed = true;
    const body = request.body;
    if (body === null) {
      cached = new Uint8Array(0);
      return cached;
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined || value.byteLength === 0) continue;
        total += value.byteLength;
        if (limit !== undefined && total > limit) {
          await reader.cancel().catch(() => undefined);
          throw makeBodyTooLargeError(limit);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    cached = out;
    return out;
  }

  return {
    get consumed() {
      return consumed;
    },
    contentLength,
    contentType,
    buffer(limit?: number): Promise<Uint8Array> {
      return readBytes(limit);
    },
    async text(limit?: number): Promise<string> {
      const bytes = await readBytes(limit);
      return new TextDecoder().decode(bytes);
    },
    async json<T = unknown>(limit?: number): Promise<T> {
      const bytes = await readBytes(limit);
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    },
    stream(): ReadableStream<Uint8Array> {
      consumed = true;
      return request.body ?? new ReadableStream<Uint8Array>({ start(c) { c.close(); } });
    },
  };
}

export async function dispatchTestRequest(app: Application, request: Request): Promise<Response> {
  if (!app.isReady) {
    await app.ready();
  }
  const url = new URL(request.url);
  const reqHeaders: Record<string, string | string[] | undefined> = {};
  request.headers.forEach((v, k) => {
    reqHeaders[k.toLowerCase()] = v;
  });
  const resHeaders = new Headers();
  let responded = false;
  let status = 200;
  let resBody: BodyInit | null = null;
  let nextFn: () => Promise<void> = async () => undefined;

  const applyOpts = (statusOrOptions?: number | ResponseOptions): void => {
    if (typeof statusOrOptions === 'number') {
      status = statusOrOptions;
    } else if (statusOrOptions !== undefined) {
      if (statusOrOptions.status !== undefined) status = statusOrOptions.status;
      if (statusOrOptions.headers !== undefined) {
        for (const [k, v] of Object.entries(statusOrOptions.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) resHeaders.append(k, item);
          } else {
            resHeaders.set(k, String(v));
          }
        }
      }
    }
  };

  const ctx: Context = {
    method: request.method.toUpperCase() as HttpMethod,
    url: `${url.pathname}${url.search}`,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    headers: reqHeaders,
    ip: '127.0.0.1',
    body: undefined,
    async readBody<T = unknown>(): Promise<T> {
      return ctx.body as T;
    },
    params: {},
    get status() {
      return status;
    },
    set status(val: number) {
      status = val;
    },
    json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
      if (responded) return;
      applyOpts(statusOrOptions);
      if (!resHeaders.has('content-type')) {
        resHeaders.set('content-type', 'application/json; charset=utf-8');
      }
      resBody = JSON.stringify(data);
      responded = true;
    },
    send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void {
      if (responded) return;
      applyOpts(statusOrOptions);
      if (typeof data === 'string') {
        if (!resHeaders.has('content-type')) {
          resHeaders.set('content-type', 'text/plain; charset=utf-8');
        }
        resBody = data;
      } else if (data instanceof Uint8Array) {
        resBody = new Uint8Array(data);
      } else {
        resBody = data as BodyInit;
      }
      responded = true;
    },
    html(content: string, statusOrOptions?: number | ResponseOptions): void {
      if (responded) return;
      applyOpts(statusOrOptions);
      resHeaders.set('content-type', 'text/html; charset=utf-8');
      resBody = content;
      responded = true;
    },
    redirect(target: string, code = 302): void {
      if (responded) return;
      status = code;
      resHeaders.set('location', target);
      responded = true;
    },
    throw(code: number, message?: string): never {
      const err = new Error(message ?? 'Error') as Error & { status: number };
      err.status = code;
      throw err;
    },
    assert(condition: unknown, code: number, message?: string): asserts condition {
      if (!condition) ctx.throw(code, message);
    },
    set(field: string, value: string | number | string[]): void {
      if (Array.isArray(value)) {
        resHeaders.delete(field);
        for (const item of value) resHeaders.append(field, item);
      } else {
        resHeaders.set(field, String(value));
      }
    },
    get(field: string): string | undefined {
      const v = reqHeaders[field.toLowerCase()];
      return Array.isArray(v) ? v.join(', ') : v;
    },
    next: () => nextFn(),
    setNext: (fn) => {
      nextFn = fn;
    },
    get responded() {
      return responded;
    },
    state: {},
    cookies: {} as Context['cookies'],
    raw: { req: request, res: undefined },
    runtime: 'node',
    platform: undefined,
    bodySource: makeWebRequestBodySource(request),
    signal: request.signal,
    sendStream: async (source: ReadableStream<Uint8Array>) => {
      resBody = source;
      responded = true;
    },
  };

  await app.callback()(ctx);
  return new Response(resBody, { status, headers: resHeaders });
}
