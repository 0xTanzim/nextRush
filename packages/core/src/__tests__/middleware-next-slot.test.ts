import type { Context, Middleware, Next } from '@nextrush/types';
import { StageKind } from '@nextrush/stage-meta';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it, vi } from 'vitest';
import { compileStageExecutor, composePipeline, MULTIPLE_NEXT_MESSAGE } from '@nextrush/stage/exec';
import { createMockContext } from './_shared/create-mock-context';

function slotContext(): { ctx: Context; slotWrites: Next[] } {
  let slot: Next = () => RESOLVED_PROMISE;
  const slotWrites: Next[] = [];
  const ctx = createMockContext({
    setNext: (fn: Next) => {
      slot = fn;
      slotWrites.push(fn);
    },
    next: () => slot(),
  });
  return { ctx, slotWrites };
}

const pass: Middleware = async (_c, next) => {
  await next();
};

const outcome = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'resolved';
  } catch (err) {
    return (err as Error).message;
  }
};

describe('generic dispatcher: slot restore after async settle', () => {
  for (let len = 2; len <= 10; len++) {
    it(`upstream ctx.next() after an async short-circuit rejects (stack length ${String(len)})`, async () => {
      const { ctx } = slotContext();
      const reached = vi.fn();
      let second = 'not-run';
      const stack: Middleware[] = [
        async (c, next) => {
          await next();
          second = await outcome(c.next());
        },
      ];
      for (let i = 1; i < len - 1; i++) stack.push(pass);
      stack.push(async () => {
        await Promise.resolve();
      });
      stack.push(reached);
      await composePipeline(stack, false, false)(ctx);
      expect(second).toBe(MULTIPLE_NEXT_MESSAGE);
      expect(reached).not.toHaveBeenCalled();
    });
  }

  for (let len = 4; len <= 9; len++) {
    it(`rejects a re-entrant ctx.next() from a middle step after downstream settled (length ${String(len)})`, async () => {
      const { ctx } = slotContext();
      let second = 'not-run';
      const stack: Middleware[] = [pass];
      for (let i = 1; i < len - 2; i++) stack.push(pass);
      stack.push(async (c, next) => {
        await next();
        second = await outcome(c.next());
      });
      stack.push(async () => undefined);
      await composePipeline(stack, false, false)(ctx);
      expect(second).toBe(MULTIPLE_NEXT_MESSAGE);
    });
  }
});

describe('generic dispatcher: terminalLast', () => {
  it('invokes the terminal step with no next and does not rewrite the slot after it', async () => {
    const { ctx, slotWrites } = slotContext();
    const received: (Next | undefined)[] = [];
    const terminal = ((_c: Context, next?: Next) => {
      received.push(next);
    }) as Middleware;
    await composePipeline([pass, pass, pass, pass, pass, pass, terminal], false, true)(ctx);
    expect(received).toEqual([undefined]);
    expect(slotWrites).toHaveLength(11);
  });

  it('passes an outer next through when one is supplied (terminalLast is inactive)', async () => {
    const { ctx } = slotContext();
    const outer = vi.fn(() => RESOLVED_PROMISE);
    const received: (Next | undefined)[] = [];
    const last = ((_c: Context, next?: Next) => {
      received.push(next);
      return next?.();
    }) as Middleware;
    await composePipeline([pass, pass, pass, pass, last], false, true)(ctx, outer);
    expect(received[0]).toBeTypeOf('function');
    expect(outer).toHaveBeenCalledTimes(1);
  });
});

describe('generic dispatcher: warning order', () => {
  it('rejects a double next() without also emitting a committed-response warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { ctx } = slotContext();
    (ctx as { responded: boolean }).responded = true;
    let second = 'not-run';
    const stack: Middleware[] = [
      pass,
      pass,
      pass,
      async (_c, next) => {
        await next();
        warn.mockClear();
        second = await outcome(next());
      },
      async () => undefined,
    ];
    await composePipeline(stack, true, false)(ctx);
    expect(second).toBe(MULTIPLE_NEXT_MESSAGE);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('seals ctx.next when a direct stage throws synchronously', async () => {
    const { ctx } = slotContext();
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.BEFORE,
          name: 'sync-throw',
          fn: () => {
            throw new Error('direct-sync-boom');
          },
        },
      ],
      { warnDoubleResponse: false },
    );
    await expect(exec(ctx)).rejects.toThrow('direct-sync-boom');
    expect(await outcome(ctx.next!())).toBe(MULTIPLE_NEXT_MESSAGE);
  });

  it('isolates ctx.next inside stageToMiddleware when mixed with an onion stage', async () => {
    const { ctx } = slotContext();
    let directNextResult: string | undefined;
    let onionRuns = 0;
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.BEFORE,
          name: 'direct-before',
          fn: async (c) => {
            directNextResult = await outcome(c.next!());
          },
        },
        {
          kind: StageKind.ONION,
          name: 'onion-stage',
          fn: async (_c, next) => {
            onionRuns++;
            await next();
          },
        },
      ],
      { warnDoubleResponse: false },
    );
    await exec(ctx);
    expect(directNextResult).toBe('resolved');
    expect(onionRuns).toBe(1);
    expect(await outcome(ctx.next!())).toBe(MULTIPLE_NEXT_MESSAGE);
  });
});
