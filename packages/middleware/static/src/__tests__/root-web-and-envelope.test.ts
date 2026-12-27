import * as fsp from 'node:fs/promises';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { safeJoin, serveStatic, statSafe } from '../index';

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, open: vi.fn(actual.open) };
});

describe('static root "/" containment', () => {
  it('safeJoin allows valid relative paths when root is "/"', () => {
    expect(safeJoin('/', '/tmp/example.txt')).toBe('/tmp/example.txt');
    expect(safeJoin('/', 'etc/hosts')).toBe('/etc/hosts');
    expect(safeJoin('/', '../escape')).toBeNull();
    expect(safeJoin('/srv/public', 'foo\0bar')).toBeNull();
    expect(safeJoin('/srv/public', '\\foo')).toBe('/srv/public/foo');
  });

  it('statSafe resolves an existing file when root is "/"', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nr-static-root-slash-'));
    const file = join(dir, 'asset.txt');
    try {
      await writeFile(file, 'ok', 'utf8');
      const stat = await statSafe(file, false, '/');
      expect(stat).not.toBeNull();
      expect(stat?.isFile()).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('property: safeJoin("/", segment) never falsely rejects safe alphanumeric paths', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/), { minLength: 1, maxLength: 4 }),
        (segments) => {
          const path = '/' + segments.join('/');
          expect(safeJoin('/', path)).toBe(path);
        },
      ),
    );
  });
});

describe('static streaming on UniversalWebContext (no ctx.raw.res)', () => {
  it('streams files larger than highWaterMark and range requests via ctx.sendStream', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nr-static-web-stream-'));
    const payload = '0123456789abcdef'.repeat(64);
    try {
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'big.txt'), payload, 'utf8');

      const mw = serveStatic({ root, highWaterMark: 64 });

      const headers = new Map<string, string>();
      let streamedBody: ReadableStream<Uint8Array> | undefined;
      const webCtx = {
        method: 'GET',
        path: '/big.txt',
        url: '/big.txt',
        headers: {},
        status: 200,
        body: undefined as unknown,
        signal: new AbortController().signal,
        raw: { req: new Request('https://example.com/big.txt'), res: undefined },
        get: (name: string) => headers.get(name.toLowerCase()),
        set: (name: string, value: string | number | string[]) => {
          headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
          return webCtx;
        },
        send: () => {
          throw new Error('should use sendStream for files exceeding highWaterMark');
        },
        sendStream: async (stream: ReadableStream<Uint8Array>) => {
          streamedBody = stream;
        },
        json: () => {},
      } as unknown as Context;

      await mw(webCtx, async () => {});
      expect(streamedBody).toBeInstanceOf(ReadableStream);
      const text = await new Response(streamedBody).text();
      expect(text).toBe(payload);
      expect(webCtx.status).toBe(200);

      const rangeHeaders = new Map<string, string>();
      let rangeStream: ReadableStream<Uint8Array> | undefined;
      const rangeCtx = {
        ...webCtx,
        headers: { range: 'bytes=0-15' },
        status: 200,
        set: (name: string, value: string | number | string[]) => {
          rangeHeaders.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
          return rangeCtx;
        },
        sendStream: async (stream: ReadableStream<Uint8Array>) => {
          rangeStream = stream;
        },
      } as unknown as Context;

      await mw(rangeCtx, async () => {});
      expect(rangeCtx.status).toBe(206);
      expect(rangeHeaders.get('content-range')).toBe(`bytes 0-15/${payload.length}`);
      expect(await new Response(rangeStream).text()).toBe('0123456789abcdef');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('closes FileHandle when ctx.sendStream rejects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nr-static-web-reject-'));
    try {
      const filePath = join(root, 'big.txt');
      await writeFile(filePath, 'x'.repeat(256), 'utf8');
      const handle = await fsp.open(filePath, 'r');
      const realClose = handle.close.bind(handle);
      const closeSpy = vi.fn(() => realClose());
      handle.close = closeSpy;
      const openMock = vi.mocked(fsp.open);
      const realOpen = openMock.getMockImplementation();
      openMock.mockResolvedValueOnce(handle);

      try {
        const mw = serveStatic({ root, highWaterMark: 32, streamTimeout: 5000 });
        const webCtx = {
          method: 'GET',
          path: '/big.txt',
          url: '/big.txt',
          headers: {},
          status: 200,
          signal: new AbortController().signal,
          raw: { req: new Request('https://example.com/big.txt'), res: undefined },
          get: () => undefined,
          set: () => webCtx,
          sendStream: async () => {
            throw new Error('sendStream boom');
          },
          send: () => {},
          json: () => {},
        } as unknown as Context;

        await expect(mw(webCtx, async () => {})).rejects.toThrow('sendStream boom');
        expect(closeSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (realOpen) openMock.mockImplementation(realOpen);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('static canonical error envelopes', () => {
  it('emits BadRequestError / BAD_REQUEST envelope for 400 malformed URI', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nr-static-err-'));
    try {
      const mw = serveStatic({ root, fallthrough: false });
      let jsonBody: unknown;
      const ctx = {
        method: 'GET',
        path: '/%E0%A4%A',
        url: '/%E0%A4%A',
        headers: {},
        status: 200,
        raw: { req: new Request('https://example.com/'), res: undefined },
        get: () => undefined,
        set: () => ctx,
        json: (body: unknown) => {
          jsonBody = body;
        },
      } as unknown as Context;

      await mw(ctx, async () => {});
      expect(ctx.status).toBe(400);
      expect(jsonBody).toMatchObject({
        schema: 'nextrush.error.v1',
        error: 'BadRequestError',
        code: 'BAD_REQUEST',
        message: 'Bad Request',
        status: 400,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('throws a branded NextRushError on missing root', () => {
    let caught: unknown;
    try {
      serveStatic({ root: '' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe('STATIC_MISSING_ROOT');
    expect((caught as { status?: number }).status).toBe(500);
    expect(typeof (caught as { toJSON?: () => unknown }).toJSON).toBe('function');
  });
});
