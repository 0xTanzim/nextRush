import type { Context } from '@nextrush/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger, type LogEntry } from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

function context(overrides: Partial<Context> = {}): Context {
  const headers = new Map<string, string>();
  return {
    method: 'GET',
    path: '/hostile',
    url: 'http://localhost/hostile',
    status: 200,
    ip: '127.0.0.1',
    query: {},
    params: {},
    state: {},
    get: (name: string) => headers.get(name.toLowerCase()),
    set: (name: string, value: string) => headers.set(name.toLowerCase(), value),
    ...overrides,
  } as unknown as Context;
}

function capturing(entries: LogEntry[], minLevel?: 'debug' | 'warn') {
  return logger({
    environment: 'development',
    ...(minLevel !== undefined ? { minLevel } : { minLevel: 'debug' }),
    transports: [
      (entry) => {
        entries.push(entry);
      },
    ],
  });
}

describe('hostile query objects', () => {
  it('survives circular values, BigInt, symbol keys and an own __proto__ key', async () => {
    const entries: LogEntry[] = [];
    const mw = capturing(entries);

    const circular: Record<string, unknown> = { label: 'loop' };
    circular.self = circular;
    const polluted = JSON.parse('{"__proto__": {"polluted": "yes"}}') as Record<string, unknown>;

    const ctx = context({
      query: {
        circular,
        big: 10n,
        [Symbol('hidden')]: 'ignored',
        ...polluted,
      } as never,
    });

    await expect(mw(ctx, async () => undefined)).resolves.toBeUndefined();

    expect(entries).toHaveLength(2);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('keeps a sensitive key redacted even when its value is an object', async () => {
    const entries: LogEntry[] = [];
    const mw = capturing(entries);

    const ctx = context({ query: { password: { nested: 'leak-me' } } as never });
    await mw(ctx, async () => undefined);

    expect(JSON.stringify(entries)).not.toContain('leak-me');
  });
});

describe('concurrent request isolation', () => {
  it('binds an independent correlation id to each of 50 overlapping requests', async () => {
    const entries: LogEntry[] = [];
    const mw = capturing(entries);
    const ids = new Set<string>();

    await Promise.all(
      Array.from({ length: 50 }, (_unused, index) =>
        (async () => {
          const ctx = context({ path: `/job/${String(index)}` });
          await mw(ctx, async () => {
            await new Promise((resolve) => setTimeout(resolve, index % 5));
          });
          const id = ctx.get('x-request-id');
          expect(id).toBeTypeOf('string');
          if (typeof id !== 'string') throw new Error('correlation id not set');
          ids.add(id);
        })(),
      ),
    );

    expect(ids.size).toBe(50);
    expect(entries).toHaveLength(100);
  });
});

describe('level filtering', () => {
  it('drops start and success records below the configured level', async () => {
    const entries: LogEntry[] = [];
    const mw = capturing(entries, 'warn');

    await mw(context(), async () => undefined);

    expect(entries).toHaveLength(0);
  });

  it('still records an error completion below the configured level', async () => {
    const entries: LogEntry[] = [];
    const mw = capturing(entries, 'warn');

    const failure = new Error('kaboom');
    await expect(
      mw(context(), async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe('error');
  });
});
