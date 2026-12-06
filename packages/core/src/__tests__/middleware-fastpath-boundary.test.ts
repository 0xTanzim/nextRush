import type { Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { compose } from '../middleware';
import { createMockContext } from './_shared/create-mock-context';

describe('compose: fast-path boundary (§6.2)', () => {
  it('len === 2 still runs the general onion path unchanged', async () => {
    const order: string[] = [];
    const mk =
      (n: number): Middleware =>
      async (_ctx, next) => {
        order.push(`${n}-before`);
        await next();
        order.push(`${n}-after`);
      };

    const composed = compose([mk(1), mk(2)]);
    await composed(createMockContext(), async () => {
      order.push('tail');
    });

    expect(order).toEqual(['1-before', '2-before', 'tail', '2-after', '1-after']);
  });

  it('len === 2 double-next() in the SECOND layer still rejects (general path guard)', async () => {
    const composed = compose([
      async (_ctx, next) => {
        await next();
      },
      async (_ctx, next) => {
        await next();
        await next();
      },
    ]);

    await expect(composed(createMockContext(), () => Promise.resolve())).rejects.toThrow(
      'next() called multiple times'
    );
  });

  it('the lone middleware need not be the router — an arbitrary app.use fn runs on the fast path', async () => {
    let ran = false;
    const arbitrary: Middleware = async (ctx, next) => {
      ran = true;
      ctx.state.touched = true;
      await next();
    };

    const ctx = createMockContext();
    const composed = compose([arbitrary]);
    await composed(ctx, () => Promise.resolve());

    expect(ran).toBe(true);
    expect(ctx.state.touched).toBe(true);
  });

  it('len === 3 preserves strict onion ordering and rejects double next() at every layer', async () => {
    const order: string[] = [];
    const mk =
      (n: number): Middleware =>
      async (_ctx, next) => {
        order.push(`${n}-before`);
        await next();
        order.push(`${n}-after`);
      };

    const composed3 = compose([mk(1), mk(2), mk(3)]);
    await composed3(createMockContext(), async () => {
      order.push('tail');
    });
    expect(order).toEqual([
      '1-before',
      '2-before',
      '3-before',
      'tail',
      '3-after',
      '2-after',
      '1-after',
    ]);

    for (const failIdx of [0, 1, 2]) {
      const mws: Middleware[] = [0, 1, 2].map((i) => async (_ctx, next) => {
        await next();
        if (i === failIdx) await next();
      });
      await expect(compose(mws)(createMockContext(), () => Promise.resolve())).rejects.toThrow(
        'next() called multiple times'
      );
    }
  });
});
