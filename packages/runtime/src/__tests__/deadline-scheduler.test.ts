import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeadlineScheduler } from '../deadline-scheduler';

describe('DeadlineScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeScheduler(): DeadlineScheduler {
    return new DeadlineScheduler({ now: () => Date.now() });
  }

  it('fires a deadline when it is due', () => {
    const scheduler = makeScheduler();
    const onDeadline = vi.fn();

    scheduler.register(1_000, onDeadline);
    vi.advanceTimersByTime(999);
    expect(onDeadline).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onDeadline).toHaveBeenCalledTimes(1);
  });

  it('does not fire a cancelled deadline', () => {
    const scheduler = makeScheduler();
    const onDeadline = vi.fn();

    const registration = scheduler.register(1_000, onDeadline);
    registration.cancel();
    vi.advanceTimersByTime(5_000);

    expect(onDeadline).not.toHaveBeenCalled();
  });

  it('treats a repeated cancel as one', () => {
    const scheduler = makeScheduler();
    const onDeadline = vi.fn();

    const registration = scheduler.register(1_000, onDeadline);
    registration.cancel();
    registration.cancel();
    vi.advanceTimersByTime(5_000);

    expect(onDeadline).not.toHaveBeenCalled();
  });

  it('serves every pending deadline from one shared timer', () => {
    const scheduler = makeScheduler();
    const first = vi.fn();
    const second = vi.fn();

    scheduler.register(1_000, first);
    scheduler.register(2_000, second);

    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(1_000);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('re-arms the shared timer for an earlier deadline', () => {
    const scheduler = makeScheduler();
    const later = vi.fn();
    const earlier = vi.fn();

    scheduler.register(5_000, later);
    scheduler.register(1_000, earlier);

    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(1_000);
    expect(earlier).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
  });

  it('keeps a later deadline reachable after an earlier one is cancelled', () => {
    const scheduler = makeScheduler();
    const first = vi.fn();
    const second = vi.fn();

    const registration = scheduler.register(1_000, first);
    scheduler.register(2_000, second);
    registration.cancel();

    vi.advanceTimersByTime(2_000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('releases the shared timer when the sweep finds nothing pending', () => {
    const scheduler = makeScheduler();

    const first = scheduler.register(1_000, vi.fn());
    const second = scheduler.register(2_000, vi.fn());
    expect(vi.getTimerCount()).toBe(1);

    first.cancel();
    second.cancel();

    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(500);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not re-arm the shared timer for every registration', () => {
    const scheduler = makeScheduler();

    for (let i = 0; i < 50; i += 1) scheduler.register(30_000, vi.fn());

    expect(vi.getTimerCount()).toBe(1);
  });

  it('serves a deadline that a callback registered', () => {
    const scheduler = makeScheduler();
    const later = vi.fn();

    scheduler.register(1_000, () => {
      scheduler.register(500, later);
    });

    vi.advanceTimersByTime(2_000);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('does not throw uncaught or drop errors when callbacks throw in the same tick', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const scheduler = makeScheduler();
      const secondFired = vi.fn();
      const later = vi.fn();
      const err1 = new Error('callback 1 failed');
      const err2 = new Error('callback 2 failed');

      scheduler.register(1_000, () => {
        throw err1;
      });
      scheduler.register(1_000, () => {
        secondFired();
        throw err2;
      });
      scheduler.register(2_000, later);

      expect(() => {
        vi.advanceTimersByTime(1_000);
      }).not.toThrow();

      expect(secondFired).toHaveBeenCalledTimes(1);
      expect(errSpy).toHaveBeenCalledTimes(2);
      expect(errSpy.mock.calls.some((call) => call.includes(err1))).toBe(true);
      expect(errSpy.mock.calls.some((call) => call.includes(err2))).toBe(true);

      vi.advanceTimersByTime(1_000);
      expect(later).toHaveBeenCalledTimes(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('delivers every error from a tick to onError after finalizing wheel state and survives throwing onError', () => {
    const reported: unknown[] = [];
    const reentrantFired = vi.fn();
    const scheduler = new DeadlineScheduler({
      now: () => Date.now(),
      onError: (err) => {
        reported.push(err);
        if (reported.length === 1) {
          scheduler.register(500, reentrantFired);
          throw new Error('onError boom');
        }
      },
    });
    const later = vi.fn();
    const fireOrder: unknown[] = [];
    const err1 = new Error('first tick err');
    const err2 = new Error('second tick err');

    scheduler.register(1_000, () => {
      fireOrder.push(err1);
      throw err1;
    });
    scheduler.register(1_000, () => {
      fireOrder.push(err2);
      throw err2;
    });
    scheduler.register(2_000, later);

    expect(() => {
      vi.advanceTimersByTime(1_000);
    }).not.toThrow();

    expect(reported).toEqual(fireOrder);
    expect(reported).toHaveLength(2);
    expect(reported).toContain(err1);
    expect(reported).toContain(err2);

    vi.advanceTimersByTime(500);
    expect(reentrantFired).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('delivers arguments via registerArg without stale-handle aliasing across slot reuse', () => {
    const scheduler = makeScheduler();
    const received: string[] = [];

    const first = scheduler.registerArg(1_000, (tag: string) => received.push(tag), 'first');
    scheduler.cancelId(first);

    const second = scheduler.registerArg(1_000, (tag: string) => received.push(tag), 'second');
    expect(second).not.toBe(first);

    scheduler.cancelId(first);
    vi.advanceTimersByTime(1_000);
    expect(received).toEqual(['second']);
  });

  it('handles 10k active deadlines across overflow revolutions cleanly', () => {
    const scheduler = makeScheduler();
    const ids: number[] = [];
    let fired = 0;

    for (let i = 0; i < 10_000; i++) {
      ids.push(
        scheduler.registerArg(
          i < 9_900 ? 30_000 : 12_000 + (i - 9_900) * 10,
          () => {
            fired += 1;
          },
          i
        )
      );
    }
    for (let i = 0; i < 9_900; i++) {
      scheduler.cancelId(ids[i]!);
    }

    vi.advanceTimersByTime(11_999);
    expect(fired).toBe(0);

    vi.advanceTimersByTime(1_500);
    expect(fired).toBe(100);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fires sub-10ms and adjacent same-tick deadlines at exact millisecond boundaries', () => {
    const scheduler = makeScheduler();
    const order: string[] = [];

    scheduler.register(15, () => order.push('15'));
    scheduler.register(12, () => order.push('12'));
    scheduler.register(5, () => order.push('5'));

    vi.advanceTimersByTime(4);
    expect(order).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(order).toEqual(['5']);
    vi.advanceTimersByTime(7);
    expect(order).toEqual(['5', '12']);
    vi.advanceTimersByTime(3);
    expect(order).toEqual(['5', '12', '15']);
  });

  it('keeps handles within 30-bit positive Smi bounds across > 4,500 generation wraps without leaking zombies', () => {
    const scheduler = makeScheduler();
    const keepLive = scheduler.registerId(30_000, vi.fn());
    for (let i = 0; i < 4_500; i += 1) {
      const id = scheduler.registerId(30_000, vi.fn());
      expect(id).toBeGreaterThan(0);
      expect(id).toBeLessThan(0x40000000);
      scheduler.cancelId(id);
    }
    const fired = vi.fn();
    scheduler.registerArg(25, fired, 'wrap-ok');
    vi.advanceTimersByTime(25);
    expect(fired).toHaveBeenCalledWith('wrap-ok');
    scheduler.cancelId(keepLive);
    vi.advanceTimersByTime(500);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads the clock at every registration so long deadlines never fire early', () => {
    const nowSpy = vi.fn(() => Date.now());
    const scheduler = new DeadlineScheduler({ now: nowSpy });

    const first = scheduler.registerArg(30_000, vi.fn(), 'a');
    expect(nowSpy).toHaveBeenCalledTimes(1);

    const ids: number[] = [];
    for (let i = 0; i < 49; i++) {
      ids.push(scheduler.registerArg(30_000, vi.fn(), i));
    }
    expect(nowSpy).toHaveBeenCalledTimes(50);

    scheduler.cancelId(first);
    for (const id of ids) scheduler.cancelId(id);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(95);

    const callsBeforeGap = nowSpy.mock.calls.length;
    const onShort = vi.fn();
    const onLong = vi.fn();
    const longId = scheduler.registerArg(5_000, onLong, 'long');
    expect(nowSpy).toHaveBeenCalledTimes(callsBeforeGap + 1);

    scheduler.registerArg(50, onShort, 'short');
    expect(nowSpy).toHaveBeenCalledTimes(callsBeforeGap + 2);

    vi.advanceTimersByTime(49);
    expect(onShort).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onShort).toHaveBeenCalledWith('short');

    vi.advanceTimersByTime(4_949);
    expect(onLong).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onLong).toHaveBeenCalledWith('long');

    scheduler.cancelId(longId);
    vi.advanceTimersByTime(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never fires early across a seeded interleaving of registrations and advances', () => {
    const scheduler = makeScheduler();
    let state = 0x2f6e2b1;
    const next = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state;
    };
    const delays = [50, 300, 1000, 5000, 30000];
    const records: { regAt: number; delay: number; firedAt: number | undefined }[] = [];
    for (let i = 0; i < 60; i++) {
      const delay = delays[next() % delays.length]!;
      const record: { regAt: number; delay: number; firedAt: number | undefined } = {
        regAt: Date.now(),
        delay,
        firedAt: undefined,
      };
      scheduler.registerArg(delay, () => {
        record.firedAt = Date.now();
      }, record);
      records.push(record);
      vi.advanceTimersByTime(1 + (next() % 200));
    }
    vi.advanceTimersByTime(60_000);
    for (const record of records) {
      expect(record.firedAt).toBeDefined();
      expect(record.firedAt!).toBeGreaterThanOrEqual(record.regAt + record.delay);
      expect(record.firedAt!).toBeLessThanOrEqual(record.regAt + record.delay + 150);
    }
  });

  it('never fires a long deadline before its full delay from registration', () => {
    const scheduler = new DeadlineScheduler();
    scheduler.registerArg(1000, vi.fn(), 'a');
    vi.advanceTimersByTime(95);
    const onB = vi.fn();
    scheduler.registerArg(1000, onB, 'b');
    vi.advanceTimersByTime(904);
    expect(onB).not.toHaveBeenCalled();
    vi.advanceTimersByTime(96);
    expect(onB).toHaveBeenCalledWith('b');
  });

  it('dispose clears armed timers and prevents pending deadlines from firing', () => {
    const scheduler = makeScheduler();
    const onDeadline = vi.fn();
    scheduler.registerArg(100, onDeadline, 'pending');
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    scheduler.dispose();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(10_000);
    expect(onDeadline).not.toHaveBeenCalled();
  });

  it('skips wheel scanning on idle ticks when _minDueMs is far in the future and still fires after min-slot cancel', () => {
    const scheduler = makeScheduler();
    const minCb = vi.fn();
    const laterCb = vi.fn();

    const minId = scheduler.registerArg(50, minCb, 'min');
    scheduler.registerArg(2_000, laterCb, 'later');
    scheduler.cancelId(minId);

    vi.advanceTimersByTime(1_999);
    expect(minCb).not.toHaveBeenCalled();
    expect(laterCb).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(laterCb).toHaveBeenCalledWith('later');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recomputes _minDueMs after the min slot is cancelled or fires so later ticks stay bounded', () => {
    const scheduler = makeScheduler();
    const minCb = vi.fn();
    const laterCb = vi.fn();

    const minId = scheduler.registerArg(50, minCb, 'min');
    scheduler.registerArg(2_000, laterCb, 'later');
    scheduler.cancelId(minId);

    const internal = scheduler as unknown as { _minDueMs: number };
    expect(Number.isNaN(internal._minDueMs)).toBe(true);

    vi.advanceTimersByTime(100);
    expect(Number.isFinite(internal._minDueMs)).toBe(true);
    expect(laterCb).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_900);
    expect(laterCb).toHaveBeenCalledWith('later');
    expect(internal._minDueMs).toBe(Infinity);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fires a newly registered earlier deadline even when registered while _minDueMs is NaN', () => {
    const scheduler = makeScheduler();
    const minCb = vi.fn();
    const laterCb = vi.fn();
    const urgentCb = vi.fn();

    const minId = scheduler.registerArg(50, minCb, 'min');
    scheduler.registerArg(2_000, laterCb, 'later');
    scheduler.cancelId(minId);

    const internal = scheduler as unknown as { _minDueMs: number };
    expect(Number.isNaN(internal._minDueMs)).toBe(true);

    scheduler.registerArg(30, urgentCb, 'urgent');
    vi.advanceTimersByTime(29);
    expect(urgentCb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(urgentCb).toHaveBeenCalledWith('urgent');

    vi.advanceTimersByTime(1_970);
    expect(laterCb).toHaveBeenCalledWith('later');
    expect(internal._minDueMs).toBe(Infinity);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not skip expired deadlines in intermediate buckets when a callback blocks across multiple ticks', () => {
    let clockMs = 0;
    const fired: string[] = [];
    const scheduler = new DeadlineScheduler({ now: () => clockMs });

    scheduler.register(20, () => {
      fired.push('A');
      clockMs = 50;
    });
    scheduler.register(30, () => {
      fired.push('B');
    });

    clockMs = 20;
    vi.advanceTimersByTime(20);
    expect(fired).toEqual(['A']);

    vi.advanceTimersByTime(1);
    expect(fired).toEqual(['A', 'B']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never aliases deadline handles across dispose() so stale cancelId cannot cancel post-dispose deadlines', () => {
    const scheduler = makeScheduler();
    const staleCb = vi.fn();
    const liveCb = vi.fn();

    const oldHandle = scheduler.registerArg(100, staleCb, 'stale');
    expect(oldHandle).toBeGreaterThan(0);

    scheduler.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(scheduler.activeCount).toBe(0);

    const newHandle = scheduler.registerArg(100, liveCb, 'live');
    expect(newHandle).toBeGreaterThan(0);
    expect(newHandle).not.toBe(oldHandle);

    scheduler.cancelId(oldHandle);
    expect(scheduler.activeCount).toBe(1);

    vi.advanceTimersByTime(100);
    expect(staleCb).not.toHaveBeenCalled();
    expect(liveCb).toHaveBeenCalledTimes(1);
    expect(liveCb).toHaveBeenCalledWith('live');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves monotonic non-zero slot generations across repeated dispose() calls and GEN_MASK wrap-around', () => {
    const scheduler = makeScheduler();
    let prev = scheduler.registerArg(50, vi.fn(), 'init');
    const seen = new Set<number>([prev]);

    for (let i = 0; i < 4094; i++) {
      scheduler.dispose();
      const next = scheduler.registerArg(50, vi.fn(), i);
      expect(next).toBeGreaterThan(0);
      expect(seen.has(next)).toBe(false);
      seen.add(next);
      scheduler.cancelId(prev);
      expect(scheduler.activeCount).toBe(1);
      prev = next;
    }

    scheduler.dispose();
    scheduler.dispose();
    const wrappedCb = vi.fn();
    const wrapped = scheduler.registerArg(50, wrappedCb, 'wrapped');
    expect(wrapped).toBeGreaterThan(0);
    expect(wrapped).not.toBe(prev);
    scheduler.cancelId(prev);
    vi.advanceTimersByTime(50);
    expect(wrappedCb).toHaveBeenCalledTimes(1);
    expect(wrappedCb).toHaveBeenCalledWith('wrapped');
  });
});
