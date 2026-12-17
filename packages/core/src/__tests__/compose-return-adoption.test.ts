import { describe, expect, it } from 'vitest';
import { compose } from '@nextrush/shared/executor';
import type { Context, Middleware } from '@nextrush/types';

function makeCtx(): Context {
  let stored: () => Promise<void> = () => Promise.resolve();
  return {
    responded: false,
    state: {},
    setNext(fn: () => Promise<void>) {
      stored = fn;
    },
    next() {
      return stored();
    },
  } as unknown as Context;
}

const passthrough: Middleware = (_ctx, next) => next();

function bothPaths(body: Middleware): Array<[string, ReturnType<typeof compose>]> {
  return [
    ['fast path (len 1)', compose([body])],
    ['general path (len 2)', compose([passthrough, body])],
  ];
}

describe('compose() adopts a non-Promise thenable rather than dropping it', () => {
  for (const [label, composed] of bothPaths((ctx) => {
    return {
      then(resolve: () => void) {
        setTimeout(() => {
          (ctx.state as Record<string, unknown>).thenableFinished = true;
          resolve();
        }, 10);
      },
    } as unknown as Promise<void>;
  })) {
    it(`${label}: does not settle until the thenable settles`, async () => {
      const ctx = makeCtx();
      const promise = composed(ctx);
      expect((ctx.state as Record<string, unknown>).thenableFinished).toBeUndefined();
      await promise;
      expect((ctx.state as Record<string, unknown>).thenableFinished).toBe(true);
    });
  }

  it('fast path: a thenable that rejects still rejects the composed promise', async () => {
    const composed = compose([
      () =>
        ({
          then(_res: () => void, rej: (e: Error) => void) {
            setTimeout(() => rej(new Error('thenable failed')), 5);
          },
        }) as unknown as Promise<void>,
    ]);
    await expect(composed(makeCtx())).rejects.toThrow('thenable failed');
  });
});

describe('compose() preserves a falsy-but-defined middleware return', () => {
  const falsyValues: Array<[string, unknown]> = [
    ['null', null],
    ['false', false],
    ['zero', 0],
    ['empty string', ''],
  ];

  for (const [name, value] of falsyValues) {
    for (const [label, composed] of bothPaths(() => value as unknown as Promise<void>)) {
      it(`${label}: resolves with ${name}, not undefined`, async () => {
        await expect(composed(makeCtx())).resolves.toBe(value);
      });
    }
  }
});

describe('compose() resolves an undefined return to undefined', () => {
  for (const [label, composed] of bothPaths(() => undefined as unknown as Promise<void>)) {
    it(`${label}: synchronous void middleware resolves to undefined`, async () => {
      await expect(composed(makeCtx())).resolves.toBeUndefined();
    });
  }

  it('fast path: a synchronous middleware still runs before the promise settles', async () => {
    const order: string[] = [];
    const composed = compose([
      (ctx) => {
        order.push('middleware');
        (ctx.state as Record<string, unknown>).ran = true;
        return undefined as unknown as Promise<void>;
      },
    ]);
    const ctx = makeCtx();
    const p = composed(ctx);
    expect(order).toEqual(['middleware']);
    await p;
    expect((ctx.state as Record<string, unknown>).ran).toBe(true);
  });
});

describe('a returned resolved promise is safe to share across concurrent invocations', () => {
  it('each concurrent caller runs its own continuation exactly once', async () => {
    const composed = compose([() => undefined as unknown as Promise<void>]);
    const completions: number[] = [];
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        composed(makeCtx()).then(() => {
          completions.push(i);
        })
      )
    );
    expect(completions).toHaveLength(25);
    expect(new Set(completions).size).toBe(25);
  });

  it('a synchronous middleware yields the shared sentinel, an async one does not', () => {
    const ctx = makeCtx();
    const syncComposed = compose([() => undefined as unknown as Promise<void>]);
    expect(syncComposed(ctx)).toBe(syncComposed(ctx));

    const asyncComposed = compose([() => Promise.resolve()]);
    expect(asyncComposed(ctx)).not.toBe(asyncComposed(ctx));
  });
});
