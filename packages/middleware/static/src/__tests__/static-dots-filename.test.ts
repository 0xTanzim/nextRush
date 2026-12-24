import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serveStatic, type NodeContext } from '../index';

function createCtx(path: string): NodeContext & { _body: unknown; _headers: Map<string, string> } {
  const headers = new Map<string, string>();
  const ctx = {
    method: 'GET',
    path,
    url: path,
    status: 200,
    headers: {},
    body: undefined as unknown,
    _body: undefined as unknown,
    _headers: headers,
    get: (name: string) => headers.get(name.toLowerCase()),
    set: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    },
    remove: (name: string) => {
      headers.delete(name.toLowerCase());
    },
    json: (data: unknown) => {
      ctx._body = data;
      ctx.body = data;
    },
    send: (data: unknown) => {
      ctx._body = data;
      ctx.body = data;
    },
    state: {},
    req: { method: 'GET', url: path, headers: {} },
    res: {
      headersSent: false,
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      writeHead: vi.fn(),
      end: vi.fn(),
      on: vi.fn(),
      once: vi.fn(),
      removeListener: vi.fn(),
    },
  };
  return ctx as unknown as NodeContext & { _body: unknown; _headers: Map<string, string> };
}

describe('serveStatic segment-level traversal checks', () => {
  let root: string;
  let outsideDir: string;

  beforeEach(() => {
    outsideDir = mkdtempSync(join(tmpdir(), 'nr-static-dots-'));
    root = join(outsideDir, 'public');
    mkdirSync(join(root, 'releases..v1'), { recursive: true });
    writeFileSync(join(outsideDir, 'secret.txt'), 'top-secret');
    writeFileSync(join(root, 'v1..v2.html'), '<h1>diff</h1>');
    writeFileSync(join(root, 'report..v2.pdf'), '%PDF-1.4');
    writeFileSync(join(root, 'releases..v1', 'report..v2.pdf'), '%PDF-nested');
  });

  afterEach(() => {
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it('allows serving legitimate files containing double dots inside filenames', async () => {
    const mw = serveStatic({ root });
    for (const reqPath of ['/v1..v2.html', '/report..v2.pdf', '/releases..v1/report..v2.pdf']) {
      const ctx = createCtx(reqPath);
      await mw(ctx as never, vi.fn().mockResolvedValue(undefined));
      expect(ctx.status).toBe(200);
    }
  });

  it('blocks raw, nested, backslash, and encoded parent-directory traversal', async () => {
    const mw = serveStatic({ root });
    const attacks = [
      '/../secret.txt',
      '/a/../v1..v2.html',
      '/a/..',
      '/..\\secret.txt',
      '/%2e%2e/secret.txt',
      '/%252e%252e/secret.txt',
      '/a/%2e%2e/secret.txt',
    ];
    for (const reqPath of attacks) {
      const ctx = createCtx(reqPath);
      await mw(ctx as never, vi.fn().mockResolvedValue(undefined));
      expect(ctx.status).toBe(403);
    }
  });
});
