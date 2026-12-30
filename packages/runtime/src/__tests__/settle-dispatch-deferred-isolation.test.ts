import { describe, expect, it, vi } from 'vitest';
import { DeadlineScheduler } from '../deadline-scheduler';
import { settleDispatch } from '../settle-dispatch';

describe('settleDispatch deferred batch failure isolation', () => {
  it('still registers sibling deadlines and releases deferred count when one entry throws', async () => {
    const scheduler = new DeadlineScheduler();
    const originalTryRegister = scheduler.tryRegisterArg.bind(scheduler);
    let calls = 0;
    vi.spyOn(scheduler, 'tryRegisterArg').mockImplementation((delay, cb, arg) => {
      calls++;
      if (calls === 1) {
        throw new Error('register-boom');
      }
      return originalTryRegister(delay, cb, arg);
    });

    const onError1 = vi.fn();
    const onTimeout2 = vi.fn(() => 'timed-out');
    let resolve1!: () => void;
    let resolve2!: () => void;
    const p1 = new Promise<void>((r) => {
      resolve1 = r;
    });
    const p2 = new Promise<void>((r) => {
      resolve2 = r;
    });

    const out1 = settleDispatch(
      { responded: false, status: 200 },
      p1,
      { flush: () => 'ok1', onError: onError1, onTimeout: () => 't1' },
      { scheduler, timeoutMs: 25, settleTurns: 1 }
    );
    const out2 = settleDispatch(
      { responded: false, status: 200 },
      p2,
      { flush: () => 'ok2', onError: () => 'e2', onTimeout: onTimeout2 },
      { scheduler, timeoutMs: 25, settleTurns: 1 }
    );

    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown): void => {
      uncaught.push(err);
    };
    process.once('uncaughtException', onUncaught);

    await new Promise((r) => setTimeout(r, 15));
    process.off('uncaughtException', onUncaught);

    expect(calls).toBe(2);
    expect(await out2).toBe('timed-out');
    expect(onTimeout2).toHaveBeenCalledTimes(1);

    resolve1();
    resolve2();
    await out1;

    const drained = await new Promise<boolean>((resolve) => {
      const done = scheduler.retire(() => resolve(true));
      if (done) resolve(true);
    });
    expect(drained).toBe(true);
  });
});
