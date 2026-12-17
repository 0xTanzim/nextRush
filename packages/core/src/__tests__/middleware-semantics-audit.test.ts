import { describe, expect, it, vi } from 'vitest';
import { compose } from '@nextrush/shared/executor';
import { Application } from '../application';
import { type Context } from '@nextrush/types';
import { createMockContext } from './_shared/create-mock-context';

function nextAwareContext(overrides: Partial<Context> = {}): Context {
  let stored: () => Promise<void> = () => Promise.resolve();
  return createMockContext({
    setNext: (fn: () => Promise<void>) => {
      stored = fn;
    },
    next: () => stored(),
    ...overrides,
  });
}

describe('Phase 2 — Middleware Semantics First-Principles Audit', () => {
  it('synchronous next() continuation executes in strict FIFO then LIFO order', async () => {
    const order: number[] = [];
    const fn = compose([
      (_ctx, next) => {
        order.push(1);
        const p = next();
        order.push(2);
        return p;
      },
      () => {
        order.push(3);
      },
    ]);
    const ctx = nextAwareContext();
    await fn(ctx);
    expect(order).toEqual([1, 3, 2]);
  });

  it('middleware calling next() without awaiting returns valid promise', async () => {
    let downstreamDone = false;
    const fn = compose([
      (_ctx, next) => {
        return next();
      },
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        downstreamDone = true;
      },
    ]);
    await fn(nextAwareContext());
    expect(downstreamDone).toBe(true);
  });

  it('exceptions thrown after an await bubble up properly', async () => {
    const fn = compose([
      async (_ctx, next) => {
        await next();
        throw new Error('throw after await');
      },
      () => undefined,
    ]);
    await expect(fn(nextAwareContext())).rejects.toThrow('throw after await');
  });

  it('errors are caught and processed by Application.handleError exactly once', async () => {
    const app = new Application();
    const errorHandlerSpy = vi.fn();
    app.setErrorHandler(errorHandlerSpy);

    app.use(async () => {
      throw new Error('app error');
    });

    const callback = app.callback();
    const ctx = nextAwareContext();
    await callback(ctx);

    expect(errorHandlerSpy).toHaveBeenCalledTimes(1);
    expect(errorHandlerSpy.mock.calls[0]?.[0]?.message).toBe('app error');
  });

  it('ctx.setNext interoperates across nested composition boundaries', async () => {
    const order: string[] = [];
    const inner = compose([
      async (ctx) => {
        order.push('inner-before');
        await ctx.next();
        order.push('inner-after');
      },
    ]);

    const outer = compose([
      async (ctx) => {
        order.push('outer-before');
        await ctx.next();
        order.push('outer-after');
      },
      inner,
    ]);

    const ctx = nextAwareContext();
    await outer(ctx, async () => {
      order.push('leaf');
    });

    expect(order).toEqual([
      'outer-before',
      'inner-before',
      'leaf',
      'inner-after',
      'outer-after',
    ]);
  });
});
