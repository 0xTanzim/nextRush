/**
 * @nextrush/runtime — shared hashed timing wheel deadline scheduler.
 *
 * @packageDocumentation
 */

const TICK_MS = 10;
const WHEEL_SIZE = 1024;
const WHEEL_MASK = WHEEL_SIZE - 1;
const IDLE_WINDOW_MS = 100;
const SLOT_STRIDE = 1_048_576;
const SLOT_MASK = SLOT_STRIDE - 1;

const defaultClock: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? () => performance.now()
    : () => Date.now();

export interface DeadlineRegistration {
  cancel(): void;
}

export interface DeadlineSchedulerOptions {
  now?: () => number;
}

type TimerHandle = ReturnType<typeof setTimeout>;
type DeadlineCallback = (arg: unknown) => void;

/**
 * Shared O(1) hashed timing wheel scheduler for Web request deadlines.
 * @internal
 */
export class DeadlineScheduler {
  readonly registerArg: <T>(delayMs: number, onDeadline: (arg: T) => void, arg: T) => number;
  readonly cancelId: (handle: number) => void;

  constructor(options: DeadlineSchedulerOptions = {}) {
    const now = options.now ?? defaultClock;
    const wheel: (number[] | undefined)[] = new Array<number[] | undefined>(WHEEL_SIZE);
    const free: number[] = [];
    const gen: number[] = [];
    const handles: number[] = [];
    const dueMs: number[] = [];
    const cbs: (DeadlineCallback | undefined)[] = [];
    const args: unknown[] = [];

    let nextSlot = 0;
    let active = 0;
    let epochMs = 0;
    let curTick = 0;
    let timer: TimerHandle | undefined;
    let armedUntil = 0;

    const arm = (delayMs: number, nowMs: number): void => {
      const win = delayMs < IDLE_WINDOW_MS ? (delayMs > 0 ? delayMs : 0) : IDLE_WINDOW_MS;
      armedUntil = nowMs + win;
      const h = setTimeout(onTimer, win);
      (h as unknown as { unref?: () => void }).unref?.();
      timer = h;
    };

    const maybeArm = (targetMs: number, delayMs: number, nowMs: number): void => {
      if (timer === undefined || targetMs < armedUntil) {
        if (timer !== undefined) clearTimeout(timer);
        arm(delayMs, nowMs);
      }
    };

    const onTimer = (): void => {
      timer = undefined;
      const nowMs = now();
      let targetTick = Math.floor((nowMs - epochMs) / TICK_MS);
      if (targetTick < curTick) targetTick = curTick;

      const span = targetTick - curTick;
      const steps = span >= WHEEL_SIZE ? WHEEL_SIZE : span + 1;
      const start = span >= WHEEL_SIZE ? 0 : curTick;
      const fireQ: unknown[] = [];

      for (let k = 0; k < steps; k++) {
        const bIdx = (start + k) & WHEEL_MASK;
        const bucket = wheel[bIdx];
        if (bucket === undefined || bucket.length === 0) continue;
        let write = 0;
        for (const h of bucket) {
          const slot = h & SLOT_MASK;
          if (handles[slot] !== h) continue;
          if (dueMs[slot]! <= nowMs) {
            fireQ.push(cbs[slot], args[slot]);
            handles[slot] = 0;
            cbs[slot] = undefined;
            args[slot] = undefined;
            free.push(slot);
            active -= 1;
          } else {
            bucket[write++] = h;
          }
        }
        if (write === 0 && bucket.length > 256) wheel[bIdx] = undefined;
        else bucket.length = write;
      }
      curTick = targetTick;

      let firstErr: unknown;
      let hasErr = false;
      try {
        for (let i = 0; i < fireQ.length; i += 2) {
          try {
            (fireQ[i] as DeadlineCallback)(fireQ[i + 1]);
          } catch (err) {
            if (!hasErr) {
              firstErr = err;
              hasErr = true;
            }
          }
        }
      } finally {
        if (active > 0) {
          const endNow = now();
          let nextWake = endNow + IDLE_WINDOW_MS;
          for (let off = 0; off <= 10; off++) {
            const bucket = wheel[(curTick + off) & WHEEL_MASK];
            if (bucket === undefined) continue;
            for (const h of bucket) {
              const s = h & SLOT_MASK;
              const d = dueMs[s];
              if (handles[s] === h && d !== undefined && d < nextWake) nextWake = d;
            }
          }
          maybeArm(nextWake, nextWake - endNow, endNow);
        }
      }
      if (hasErr) throw firstErr;
    };

    this.registerArg = <T>(delayMs: number, onDeadline: (arg: T) => void, arg: T): number => {
      const ts = now();
      if (active === 0) {
        epochMs = ts;
        curTick = 0;
      }

      const safeDelay = delayMs > 0 ? delayMs : 0;
      const due = ts + safeDelay;
      let dueTick = Math.floor((due - epochMs) / TICK_MS);
      if (dueTick < curTick) dueTick = curTick;

      const popped = free.pop();
      const slot = popped ?? nextSlot++;
      const g = (((gen[slot] ?? 0) + 1) >>> 0) || 1;
      gen[slot] = g;

      const handle = g * SLOT_STRIDE + slot;
      handles[slot] = handle;
      dueMs[slot] = due;
      cbs[slot] = onDeadline as DeadlineCallback;
      args[slot] = arg;
      active += 1;

      (wheel[dueTick & WHEEL_MASK] ??= []).push(handle);
      maybeArm(due, safeDelay, ts);
      return handle;
    };

    this.cancelId = (handle: number): void => {
      if (handle <= 0) return;
      const slot = handle & SLOT_MASK;
      if (handles[slot] !== handle) return;
      handles[slot] = 0;
      cbs[slot] = undefined;
      args[slot] = undefined;
      free.push(slot);
      active -= 1;
    };
  }

  registerId(delayMs: number, onDeadline: () => void): number {
    return this.registerArg(delayMs, onDeadline, undefined);
  }

  register(delayMs: number, onDeadline: () => void): DeadlineRegistration {
    const id = this.registerId(delayMs, onDeadline);
    let done = false;
    return {
      cancel: (): void => {
        if (!done) {
          done = true;
          this.cancelId(id);
        }
      },
    };
  }
}
