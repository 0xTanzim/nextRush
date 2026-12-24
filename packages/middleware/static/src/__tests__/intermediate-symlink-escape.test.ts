import type { Context } from '@nextrush/types';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveStatic, statSafe } from '../index';

let base: string;
let root: string;
let outside: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'nextrush-static-symlink-'));
  root = join(base, 'root');
  outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'TOP-SECRET', 'utf8');
  symlinkSync(outside, join(root, 'linkdir'));
  writeFileSync(join(root, 'safe.txt'), 'inside', 'utf8');
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function createMockContext(path: string): Context & { _body: unknown; _status: number } {
  let status = 200;
  let body: unknown = null;
  const nextCalled = { v: false };
  const ctx = {
    method: 'GET',
    url: path,
    path,
    query: {},
    headers: {},
    ip: '127.0.0.1',
    body: null,
    readBody: async <T = unknown>() => null as T,
    params: {},
    state: {},
    raw: { req: {} as never, res: {} as never },
    json(data: unknown) {
      body = data;
    },
    send(data: unknown) {
      body = data;
    },
    html() {},
    redirect() {},
    set() {},
    get() {
      return undefined;
    },
    async next() {
      nextCalled.v = true;
    },
    _body: null as unknown,
    _status: 200,
    get responded() {
      return body !== null;
    },
  };
  Object.defineProperty(ctx, 'status', {
    get: () => status,
    set: (v: number) => {
      status = v;
    },
  });
  Object.defineProperty(ctx, '_body', { get: () => body });
  Object.defineProperty(ctx, '_status', { get: () => status });
  return ctx as unknown as Context & { _body: unknown; _status: number };
}

describe('intermediate symlink escape (NR-RT-004)', () => {
  it('statSafe returns null for a file reached via an intermediate symlink outside root when followSymlinks=false', async () => {
    const target = join(root, 'linkdir', 'secret.txt');
    const stat = await statSafe(target, false, root);
    expect(stat).toBeNull();
  });

  it('serveStatic does not expose files outside root via intermediate symlinked directory', async () => {
    const mw = serveStatic({ root, followSymlinks: false, fallthrough: false });
    const ctx = createMockContext('/linkdir/secret.txt');
    await mw(ctx, async () => {});
    expect(typeof ctx._body === 'string' ? ctx._body : '').not.toContain('TOP-SECRET');
    expect(ctx._status === 404 || ctx._body === null || ctx._status >= 400).toBe(true);
  });

  it('still serves ordinary in-root files', async () => {
    const mw = serveStatic({ root, followSymlinks: false });
    const ctx = createMockContext('/safe.txt');
    await mw(ctx, async () => {});
    const body =
      typeof ctx._body === 'string'
        ? ctx._body
        : Buffer.isBuffer(ctx._body)
          ? ctx._body.toString('utf8')
          : '';
    expect(body).toBe('inside');
    expect(ctx._status).toBe(200);
  });
});
