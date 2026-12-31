import { toInstant, type Instant } from './engine.js';
import { duration, invalidOption } from './errors.js';
import { buildScheduler, requireObject, type Clock } from './scheduler.js';
import type { ScheduleEvent, ScheduleOptions, Scheduler, ScheduleTenant } from './types.js';

const DEFAULT_NOW = Date.UTC(2026, 0, 1);

export interface ManualClock extends Clock {
  now(): number;
  advance(ms: number): Promise<void>;
  jump(ms: number): void;
  pending(): number;
}

export interface TestScheduleOptions<T extends ScheduleTenant = ScheduleTenant> extends ScheduleOptions<T> {
  readonly now?: Instant;
  readonly clock?: ManualClock;
}

export interface TestSchedule {
  readonly schedule: Scheduler;
  readonly clock: ManualClock;
  readonly events: readonly ScheduleEvent[];
}

interface Pending {
  readonly id: number;
  readonly due: number;
  readonly fn: () => void;
}

const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

export function createManualClock(initial: Instant = DEFAULT_NOW): ManualClock {
  let wall = toInstant(initial);
  let elapsed = 0;
  let seq = 0;
  const timers = new Map<number, Pending>();

  const earliest = (): Pending | undefined => {
    let best: Pending | undefined;
    for (const t of timers.values()) if (best === undefined || t.due < best.due) best = t;
    return best;
  };
  const moveTo = (target: number): void => {
    wall += target - elapsed;
    elapsed = target;
  };

  return {
    now: () => wall,
    setTimer(fn, delayMs) {
      const id = ++seq;
      timers.set(id, { id, due: elapsed + Math.max(0, Math.trunc(delayMs)), fn });
      return id;
    },
    clearTimer(handle) {
      timers.delete(handle as number);
    },
    async advance(ms) {
      const target = elapsed + duration('advance', ms, 0, Number.MAX_SAFE_INTEGER);
      await flush();
      for (let t = earliest(); t !== undefined && t.due <= target; t = earliest()) {
        timers.delete(t.id);
        moveTo(t.due);
        t.fn();
        await flush();
      }
      moveTo(target);
      await flush();
    },
    jump(ms) {
      if (!Number.isSafeInteger(ms)) throw invalidOption('jump', ms, 'Pass jump() an integer number of milliseconds.');
      wall = toInstant(wall + ms);
    },
    pending: () => timers.size,
  };
}

export function createTestSchedule<T extends ScheduleTenant = ScheduleTenant>(options?: TestScheduleOptions<T>): TestSchedule {
  const { now, clock: given, ...rest } = requireObject('options', options);
  const clock = given ?? createManualClock(now);
  const events: ScheduleEvent[] = [];
  const listener = rest.onEvent;
  if (listener !== undefined && typeof listener !== 'function') {
    throw invalidOption('onEvent', listener, 'Pass onEvent as a function.');
  }
  const schedule = buildScheduler(
    {
      ...(rest as ScheduleOptions),
      onEvent: (event) => {
        events.push(event);
        return listener?.(event);
      },
    },
    clock
  );
  return { schedule, clock, events };
}
