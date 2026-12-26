import type { Context } from '@nextrush/types';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { serveStatic } from '../index';

let tempDir: string;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'nextrush-static-query-'));
  writeFileSync(join(tempDir, 'search.json'), '{"ok":true}', 'utf8');
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function createStaticContext(method: string, path = '/search.json'): Context {
  let status = 200;
  return {
    method: method as Context['method'],
    url: path,
    path,
    query: {},
    headers: {},
    ip: '127.0.0.1',
    body: null,
    params: {},
    get status() {
      return status;
    },
    set status(val: number) {
      status = val;
    },
    state: {},
    raw: { req: {} as never, res: {} as never },
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: () => undefined,
    next: async () => {},
  } as unknown as Context;
}

describe('HTTP QUERY method in @nextrush/static', () => {
  it('passes QUERY requests through to next() without intercepting static paths', async () => {
    const mw = serveStatic({ root: tempDir, fallthrough: false });
    const ctx = createStaticContext('QUERY', '/search.json');
    const next = vi.fn(async () => {});

    await mw(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.json).not.toHaveBeenCalled();
  });
});
