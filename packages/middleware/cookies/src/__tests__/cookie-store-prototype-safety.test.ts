import { describe, expect, it, vi } from 'vitest';
import { UNINITIALIZED_COOKIES } from '@nextrush/errors/capabilities';
import { cookies } from '../middleware';

function createMockContext(cookieHeader?: string) {
  const ctx = {
    method: 'GET',
    url: '/',
    path: '/',
    query: {},
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    ip: '127.0.0.1',
    body: undefined,
    params: {},
    status: 200,
    state: {} as Record<string, unknown>,
    cookies: UNINITIALIZED_COOKIES,
    raw: { req: {}, res: {} },
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    throw: vi.fn(),
    assert: vi.fn(),
    set: vi.fn(),
    get: vi.fn((field: string) => (field.toLowerCase() === 'cookie' ? cookieHeader : undefined)),
  };
  return ctx;
}

const createNext = () => vi.fn().mockResolvedValue(undefined);

async function storeFor(cookieHeader: string) {
  const ctx = createMockContext(cookieHeader);
  await cookies()(ctx as never, createNext());
  return ctx;
}

describe('cookie store prototype and delete hygiene', () => {
  it('returns an Object.prototype snapshot from all() without breaking Object.prototype methods', async () => {
    const ctx = await storeFor('a=1; b=2');
    const all = ctx.cookies.all();
    expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(all, 'a')).toBe(true);
    expect(all).toEqual({ a: '1', b: '2' });
  });

  it('delete() hides the cookie without mutating snapshots already handed out', async () => {
    const ctx = await storeFor('a=1; b=2');
    const before = ctx.cookies.all();
    ctx.cookies.delete('a');
    expect(ctx.cookies.get('a')).toBeUndefined();
    expect(ctx.cookies.has('a')).toBe(false);
    expect(before).toEqual({ a: '1', b: '2' });
    expect(ctx.cookies.all()).toEqual({ b: '2' });
  });

  it('never resolves inherited Object.prototype members as cookies', async () => {
    const ctx = await storeFor('real=1');
    expect(ctx.cookies.get('toString')).toBeUndefined();
    expect(ctx.cookies.get('constructor')).toBeUndefined();
    expect(ctx.cookies.has('toString')).toBe(false);
    expect(ctx.cookies.has('__proto__')).toBe(false);

    const polluted = await storeFor('toString=x; constructor=y; __proto__=z; real=1');
    const all = polluted.cookies.all();
    expect(Object.getPrototypeOf(all)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(all, '__proto__')?.value).toBe('z');
    expect(all.real).toBe('1');
    expect(polluted.cookies.get('real')).toBe('1');
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['real', '__proto__', 'constructor', 'toString']));
  });

  it('queues a delete issued before the first read so the cookie never surfaces', async () => {
    const ctx = createMockContext('a=1; b=2');
    await cookies()(ctx as never, createNext());
    ctx.cookies.delete('a');
    expect(ctx.cookies.get('a')).toBeUndefined();
    expect(ctx.cookies.all()).toEqual({ b: '2' });
  });
});
