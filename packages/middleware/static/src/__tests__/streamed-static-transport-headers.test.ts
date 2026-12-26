import * as fsp from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { REMOVE_RESPONSE_HEADER_KEY } from '@nextrush/http-codec/symbols';
import type { Context } from '@nextrush/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getMimeType, serveStatic, type StaticOptions } from '../index';
import { sendFile } from '../send-file';

const LARGE_BYTES = 256 * 1024 + 7;
const LARGE_BODY = 'A'.repeat(LARGE_BYTES);
const SMALL_BODY = 'hello wire';

interface WireResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

interface Harness {
  port: number;
  close: () => Promise<void>;
}

function createStagedNodeContext(req: IncomingMessage, res: ServerResponse): Context {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, 'http://127.0.0.1');
  const staged = new Map<string, string | number | readonly string[]>();
  let status = 200;
  let responded = false;

  const flushHeaders = () => {
    const out: Record<string, string | number | readonly string[]> = {};
    for (const [k, v] of staged) {
      out[k] = v;
    }
    res.writeHead(status, out as never);
  };

  const ctx = {
    method: req.method ?? 'GET',
    path: parsed.pathname,
    url: rawUrl,
    headers: req.headers,
    raw: { req, res },
    get status() {
      return status;
    },
    set status(code: number) {
      status = code;
    },
    set(field: string, value: string | number | readonly string[]) {
      staged.set(field.toLowerCase(), value);
      return ctx;
    },
    [REMOVE_RESPONSE_HEADER_KEY](field: string) {
      staged.delete(field.toLowerCase());
    },
    redirect(location: string, code = 302) {
      status = code;
      staged.set('location', location);
      responded = true;
      flushHeaders();
      res.end();
    },
    send(body?: unknown) {
      responded = true;
      if (body instanceof Readable) {
        flushHeaders();
        body.pipe(res);
        return;
      }
      flushHeaders();
      if (body === null || body === undefined) {
        res.end();
      } else if (Buffer.isBuffer(body) || typeof body === 'string') {
        res.end(body);
      } else {
        res.end(typeof body === 'number' || typeof body === 'boolean' ? String(body) : '');
      }
    },
    get _responded() {
      return responded;
    },
  };

  return ctx as unknown as Context;
}

async function startHarness(options: StaticOptions): Promise<Harness> {
  const middleware = serveStatic(options);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const ctx = createStagedNodeContext(req, res);
    void Promise.resolve(
      middleware(ctx, async () => {
        if (!(ctx as unknown as { _responded: boolean })._responded && !res.headersSent) {
          res.statusCode = 404;
          res.end('Not Found');
        }
      })
    ).catch(() => {
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 500;
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

async function request(
  port: number,
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {}
): Promise<WireResponse> {
  const res = await fetch(`http://127.0.0.1:${String(port)}${path}`, {
    method: init.method ?? 'GET',
    headers: init.headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  const body = Buffer.from(await res.arrayBuffer());
  const headers: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return { status: res.status, headers, body };
}

let root: string;
let streamed: Harness;
let rangesDisabled: Harness;
let plain: Harness;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'nextrush-static-wire-'));
  writeFileSync(join(root, 'large.html'), LARGE_BODY, 'utf8');
  writeFileSync(join(root, 'small.txt'), SMALL_BODY, 'utf8');
  mkdirSync(join(root, 'sub'));
  writeFileSync(join(root, 'sub', 'index.html'), '<h1>sub</h1>', 'utf8');

  streamed = await startHarness({ root, untrusted: true, maxAge: 60, highWaterMark: 1024 });
  rangesDisabled = await startHarness({ root, acceptRanges: false, highWaterMark: 1024 });
  plain = await startHarness({ root });
});

afterAll(async () => {
  await streamed.close();
  await rangesDisabled.close();
  await plain.close();
  rmSync(root, { recursive: true, force: true });
});

describe('a streamed static file reaches the wire with its headers', () => {
  it('sends the neutralizing header set for a file above the stream threshold', async () => {
    const res = await request(streamed.port, '/large.html');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-length']).toBe(String(LARGE_BYTES));
    expect(res.headers['content-disposition']).toBe('attachment');
    expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['cache-control']).toContain('max-age=60');
    expect(res.headers['etag']).toMatch(/^W\/"/);
    expect(res.headers['last-modified']).toBeDefined();
    expect(res.headers['transfer-encoding']).toBeUndefined();
  });

  it('sends the streamed bytes themselves', async () => {
    const res = await request(streamed.port, '/large.html');

    expect(res.body.byteLength).toBe(LARGE_BYTES);
    expect(res.body.equals(Buffer.from(LARGE_BODY))).toBe(true);
  });

  it('streams from the descriptor instead of reading the file into memory', async () => {
    const handle = await fsp.open(join(root, 'large.html'), 'r');
    const prototype = Object.getPrototypeOf(handle) as { readFile: () => Promise<Buffer> };
    await handle.close();
    const readFile = vi.spyOn(prototype, 'readFile');

    try {
      const res = await request(streamed.port, '/large.html');
      expect(res.body.byteLength).toBe(LARGE_BYTES);
      expect(readFile).not.toHaveBeenCalled();
    } finally {
      readFile.mockRestore();
    }
  });

  it('detaches its response close listener after normal stream completion', async () => {
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      statusCode: 200,
      removeHeader() {},
      end() {},
    });
    const keepListener = () => undefined;
    response.on('close', keepListener);
    const baseline = response.listenerCount('close');
    const ctx = {
      method: 'GET',
      headers: {},
      raw: { req: {}, res: response },
      set() {
        return ctx;
      },
      send(body: unknown) {
        if (body instanceof Readable) body.resume();
      },
    };
    const filePath = join(root, 'large.html');
    const stat = await fsp.stat(filePath);

    await sendFile(ctx as never, filePath, stat, {
      root,
      prefix: '',
      followSymlinks: false,
      index: 'index.html',
      dotfiles: 'ignore',
      etag: false,
      lastModified: false,
      maxAge: 0,
      immutable: false,
      acceptRanges: true,
      extensions: [],
      fallthrough: true,
      redirect: true,
      cacheControlValue: '',
      highWaterMark: 1,
      streamTimeout: 0,
      untrusted: false,
      xContentTypeOptions: false,
    });

    expect(response.listenerCount('close')).toBe(baseline);
  });
});

describe('a streamed range request reaches the wire with its status', () => {
  it('answers a satisfiable range with 206 and the range headers', async () => {
    const res = await request(streamed.port, '/large.html', { headers: { range: 'bytes=0-3' } });

    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 0-3/${String(LARGE_BYTES)}`);
    expect(res.headers['content-length']).toBe('4');
    expect(res.body.toString('utf8')).toBe('AAAA');
  });

  it('answers an unsatisfiable range with 416 and no body length', async () => {
    const res = await request(streamed.port, '/large.html', {
      headers: { range: `bytes=${String(LARGE_BYTES + 900)}-` },
    });

    expect(res.status).toBe(416);
    expect(res.headers['content-range']).toBe(`bytes */${String(LARGE_BYTES)}`);
    expect(res.headers['content-length']).toBeUndefined();
    expect(res.body.byteLength).toBe(0);
  });

  it('ignores the range header when acceptRanges is disabled', async () => {
    const res = await request(rangesDisabled.port, '/large.html', { headers: { range: 'bytes=0-3' } });

    expect(res.status).toBe(200);
    expect(res.headers['content-range']).toBeUndefined();
    expect(res.body.byteLength).toBe(LARGE_BYTES);
  });

  it('ignores unknown range units, multi-range requests, and stale If-Range validators with 200 (RT-ASSETS-5)', async () => {
    const unknownUnit = await request(plain.port, '/small.txt', {
      headers: { range: 'items=0-3' },
    });
    expect(unknownUnit.status).toBe(200);
    expect(unknownUnit.headers['content-range']).toBeUndefined();
    expect(unknownUnit.body.toString('utf8')).toBe(SMALL_BODY);

    const multiRange = await request(plain.port, '/small.txt', {
      headers: { range: 'bytes=0-1,3-4' },
    });
    expect(multiRange.status).toBe(200);
    expect(multiRange.headers['content-range']).toBeUndefined();
    expect(multiRange.body.toString('utf8')).toBe(SMALL_BODY);

    const staleIfRangeEtag = await request(plain.port, '/small.txt', {
      headers: { range: 'bytes=0-3', 'if-range': '"stale-etag"' },
    });
    expect(staleIfRangeEtag.status).toBe(200);
    expect(staleIfRangeEtag.headers['content-range']).toBeUndefined();
    expect(staleIfRangeEtag.body.toString('utf8')).toBe(SMALL_BODY);

    const staleIfRangeDate = await request(plain.port, '/small.txt', {
      headers: { range: 'bytes=0-3', 'if-range': 'Thu, 01 Jan 1970 00:00:00 GMT' },
    });
    expect(staleIfRangeDate.status).toBe(200);
    expect(staleIfRangeDate.headers['content-range']).toBeUndefined();
    expect(staleIfRangeDate.body.toString('utf8')).toBe(SMALL_BODY);

    const full = await request(plain.port, '/small.txt');
    const lastMod = full.headers['last-modified'];
    expect(typeof lastMod).toBe('string');
    const matchingIfRangeDate = await request(plain.port, '/small.txt', {
      headers: { range: 'bytes=0-3', 'if-range': lastMod! },
    });
    expect(matchingIfRangeDate.status).toBe(206);
    expect(matchingIfRangeDate.body.toString('utf8')).toBe(SMALL_BODY.slice(0, 4));
  });
});

describe('a streamed HEAD response reaches the wire with the GET headers', () => {
  it('answers HEAD with the representation headers and an empty body', async () => {
    const res = await request(streamed.port, '/large.html', { method: 'HEAD' });

    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBe(String(LARGE_BYTES));
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe('attachment');
    expect(res.headers['etag']).toMatch(/^W\/"/);
    expect(res.body.byteLength).toBe(0);
  });

  it('answers HEAD on a buffered file with its length and an empty body', async () => {
    const res = await request(streamed.port, '/small.txt', { method: 'HEAD' });

    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBe(String(SMALL_BODY.length));
    expect(res.body.byteLength).toBe(0);
  });
});

describe('a directory redirect reaches the wire with its status', () => {
  it('answers 301 with the trailing-slash Location', async () => {
    const res = await request(plain.port, '/sub');

    expect(res.status).toBe(301);
    expect(res.headers['location']).toBe('/sub/');
  });

  it('serves the directory index once the trailing slash is present', async () => {
    const res = await request(plain.port, '/sub/');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.body.toString('utf8')).toBe('<h1>sub</h1>');
  });
});

describe('a buffered static file is unchanged', () => {
  it('serves the small file with its own content type and length', async () => {
    const res = await request(streamed.port, '/small.txt');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe(getMimeType('small.txt'));
    expect(res.headers['content-length']).toBe(String(SMALL_BODY.length));
    expect(res.body.toString('utf8')).toBe(SMALL_BODY);
  });

  it('leaves the connection usable for a following request', async () => {
    const first = await request(streamed.port, '/large.html');
    const second = await request(streamed.port, '/small.txt');

    expect(first.status).toBe(200);
    expect(second.body.toString('utf8')).toBe(SMALL_BODY);
  });
});

describe('streamed static error responses clear staged Content-Length before ending', () => {
  it('removes Content-Length on stream error and timeout before ending empty response', async () => {
    const { sendFile } = await import('../send-file');
    const filePath = join(root, 'large.html');

    for (const mode of ['error', 'timeout'] as const) {
      const removed: string[] = [];
      const resHeaders = new Map<string, string | number>();
      let ended = false;
      let statusCode = 200;
      const closeListeners: (() => void)[] = [];
      const rawRes = {
        headersSent: false,
        get statusCode() {
          return statusCode;
        },
        set statusCode(code: number) {
          statusCode = code;
        },
        setHeader(name: string, val: string | number) {
          resHeaders.set(name.toLowerCase(), val);
        },
        removeHeader(name: string) {
          removed.push(name.toLowerCase());
          resHeaders.delete(name.toLowerCase());
        },
        on(event: string, fn: () => void) {
          if (event === 'close') closeListeners.push(fn);
        },
        removeListener(event: string, fn: () => void) {
          if (event !== 'close') return;
          const index = closeListeners.indexOf(fn);
          if (index !== -1) closeListeners.splice(index, 1);
        },
        end() {
          ended = true;
        },
      };

      const staged = new Map<string, string | number>();
      const ctx = {
        method: 'GET',
        path: '/large.html',
        url: '/large.html',
        headers: {},
        raw: { req: {}, res: rawRes },
        status: 200,
        set(field: string, val: string | number) {
          staged.set(field.toLowerCase(), val);
          return ctx;
        },
        [REMOVE_RESPONSE_HEADER_KEY](field: string) {
          staged.delete(field.toLowerCase());
        },
        send(body?: unknown) {
          for (const [k, v] of staged) rawRes.setHeader(k, v);
          if (body instanceof Readable) {
            body.pause();
            if (mode === 'error') {
              queueMicrotask(() => body.destroy(new Error('disk read fault')));
            }
          }
        },
      };

      const stat = await fsp.stat(filePath);
      await expect(
        sendFile(ctx as never, filePath, stat, {
          root,
          prefix: '',
          followSymlinks: false,
          index: 'index.html',
          dotfiles: 'ignore',
          etag: true,
          lastModified: true,
          maxAge: 0,
          immutable: false,
          acceptRanges: true,
          extensions: [],
          fallthrough: true,
          redirect: true,
          cacheControlValue: '',
          highWaterMark: 1,
          streamTimeout: mode === 'timeout' ? 15 : 5000,
          untrusted: false,
          xContentTypeOptions: true,
        })
      ).rejects.toThrow();

      expect(ended).toBe(true);
      expect(statusCode).toBe(mode === 'timeout' ? 504 : 500);
      expect(removed).toContain('content-length');
      expect(resHeaders.has('content-length')).toBe(false);
    }
  });

  it('destroys nodeRes when a stream error or timeout occurs after headersSent', async () => {
    const filePath = join(root, 'large.html');
    const stat = await fsp.stat(filePath);

    for (const mode of ['error', 'timeout'] as const) {
      const destroy = vi.fn();
      const closeListeners: (() => void)[] = [];
      const rawRes = {
        headersSent: true,
        writableEnded: false,
        destroyed: false,
        statusCode: 200,
        removeHeader: vi.fn(),
        end: vi.fn(),
        destroy,
        on(event: string, fn: () => void) {
          if (event === 'close') closeListeners.push(fn);
        },
        removeListener(event: string, fn: () => void) {
          if (event !== 'close') return;
          const index = closeListeners.indexOf(fn);
          if (index !== -1) closeListeners.splice(index, 1);
        },
      };

      const ctx = {
        method: 'GET',
        path: '/large.html',
        url: '/large.html',
        headers: {},
        raw: { req: {}, res: rawRes },
        status: 200,
        set() {
          return ctx;
        },
        send(body?: unknown) {
          if (body instanceof Readable) {
            body.pause();
            if (mode === 'error') {
              queueMicrotask(() => body.destroy(new Error('late disk read fault')));
            }
          }
        },
      };

      await expect(
        sendFile(ctx as never, filePath, stat, {
          root,
          prefix: '',
          followSymlinks: false,
          index: 'index.html',
          dotfiles: 'ignore',
          etag: false,
          lastModified: false,
          maxAge: 0,
          immutable: false,
          acceptRanges: true,
          extensions: [],
          fallthrough: true,
          redirect: true,
          cacheControlValue: '',
          highWaterMark: 1,
          streamTimeout: mode === 'timeout' ? 15 : 5000,
          untrusted: false,
          xContentTypeOptions: false,
        })
      ).rejects.toThrow();

      expect(destroy).toHaveBeenCalledTimes(1);
      expect(rawRes.end).not.toHaveBeenCalled();
    }
  });

  it('commits Content-Length before send(null) on HEAD requests for full and range responses', async () => {
    const filePath = join(root, 'large.html');
    const stat = await fsp.stat(filePath);

    for (const headers of [{}, { range: 'bytes=0-3' }] as Record<string, string>[]) {
      const staged = new Map<string, string | number>();
      let frozen = false;
      let committedBody: unknown = 'unset';
      const ctx = {
        method: 'HEAD',
        path: '/large.html',
        url: '/large.html',
        headers,
        raw: {},
        status: 200,
        set(field: string, value: string | number) {
          if (!frozen) {
            staged.set(field.toLowerCase(), value);
          }
          return ctx;
        },
        send(body?: unknown) {
          committedBody = body;
          frozen = true;
        },
      };

      await sendFile(ctx as never, filePath, stat, {
        root,
        prefix: '',
        followSymlinks: false,
        index: 'index.html',
        dotfiles: 'ignore',
        etag: false,
        lastModified: false,
        maxAge: 0,
        immutable: false,
        acceptRanges: true,
        extensions: [],
        fallthrough: true,
        redirect: true,
        cacheControlValue: '',
        highWaterMark: 1024,
        streamTimeout: 5000,
        untrusted: false,
        xContentTypeOptions: false,
        setHeaders() {
          staged.delete('content-length');
        },
      });

      const expected = headers.range ? 4 : LARGE_BYTES;
      expect(staged.get('content-length')).toBe(expected);
      expect(committedBody).toBeNull();
    }
  });

  it('errors aborted web streams with NextRushError code NR_STATIC_STREAM_ABORTED when signal.reason is absent', async () => {
    const { NextRushError } = await import('@nextrush/errors');
    const filePath = join(root, 'large.html');
    const stat = await fsp.stat(filePath);
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    let capturedStream: ReadableStream<Uint8Array> | undefined;
    const ctx = {
      method: 'GET',
      path: '/large.html',
      url: '/large.html',
      headers: {},
      raw: {},
      signal,
      status: 200,
      set() {
        return ctx;
      },
      async sendStream(stream: ReadableStream<Uint8Array>) {
        capturedStream = stream;
      },
    };

    await sendFile(ctx as never, filePath, stat, {
      root,
      prefix: '',
      followSymlinks: false,
      index: 'index.html',
      dotfiles: 'ignore',
      etag: false,
      lastModified: false,
      maxAge: 0,
      immutable: false,
      acceptRanges: true,
      extensions: [],
      fallthrough: true,
      redirect: true,
      cacheControlValue: '',
      highWaterMark: 1024,
      streamTimeout: 5000,
      untrusted: false,
      xContentTypeOptions: false,
    });

    expect(capturedStream).toBeDefined();
    const reader = capturedStream!.getReader();
    await expect(reader.read()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof NextRushError &&
        err.code === 'NR_STATIC_STREAM_ABORTED' &&
        err.status === 499
    );
  });
});
