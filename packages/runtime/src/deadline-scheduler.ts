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
  private readonly _nw: () => number;
  private readonly _w: (number[] | undefined)[] = new Array<number[] | undefined>(WHEEL_SIZE);
  private readonly _f: number[] = [];
  private readonly _g: number[] = [];
  private readonly _h: number[] = [];
  private readonly _d: number[] = [];
  private readonly _c: (DeadlineCallback | undefined)[] = [];
  private readonly _a: unknown[] = [];
  private _ns = 0;
  private _ac = 0;
  private _ep = 0;
  private _ct = 0;
  private _tm: TimerHandle | undefined = undefined;
  private _au = 0;
  private readonly _ot = (): void => {
    this._tick();
  };

  constructor(options: DeadlineSchedulerOptions = {}) {
    this._nw = options.now ?? defaultClock;
  }

  private _arm(delayMs: number, nowMs: number): void {
    const win = delayMs < IDLE_WINDOW_MS ? (delayMs > 0 ? delayMs : 0) : IDLE_WINDOW_MS;
    this._au = nowMs + win;
    const h = setTimeout(this._ot, win);
    (h as unknown as { unref?: () => void }).unref?.();
    this._tm = h;
  }

  private _maybeArm(targetMs: number, delayMs: number, nowMs: number): void {
    if (this._tm === undefined || targetMs < this._au) {
      if (this._tm !== undefined) clearTimeout(this._tm);
      this._arm(delayMs, nowMs);
    }
  }

  private _tick(): void {
    this._tm = undefined;
    const nw = this._nw;
    const wheel = this._w;
    const handles = this._h;
    const dueMs = this._d;
    const cbs = this._c;
    const args = this._a;
    const free = this._f;
    const nowMs = nw();
    let targetTick = Math.floor((nowMs - this._ep) / TICK_MS);
    if (targetTick < this._ct) targetTick = this._ct;

    const span = targetTick - this._ct;
    const steps = span >= WHEEL_SIZE ? WHEEL_SIZE : span + 1;
    const start = span >= WHEEL_SIZE ? 0 : this._ct;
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
          this._ac -= 1;
        } else {
          bucket[write++] = h;
        }
      }
      if (write === 0 && bucket.length > 256) wheel[bIdx] = undefined;
      else bucket.length = write;
    }
    this._ct = targetTick;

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
      if (this._ac > 0) {
        const endNow = nw();
        let nextWake = endNow + IDLE_WINDOW_MS;
        for (let off = 0; off <= 10; off++) {
          const bucket = wheel[(targetTick + off) & WHEEL_MASK];
          if (bucket === undefined) continue;
          for (const h of bucket) {
            const s = h & SLOT_MASK;
            const d = dueMs[s];
            if (handles[s] === h && d !== undefined && d < nextWake) nextWake = d;
          }
        }
        this._maybeArm(nextWake, nextWake - endNow, endNow);
      } else {
        this._au = 0;
      }
    }
    if (hasErr) throw firstErr;
  }

  registerArg<T>(delayMs: number, onDeadline: (arg: T) => void, arg: T): number {
    const ts = this._nw();
    if (this._ac === 0) {
      this._ep = ts;
      this._ct = 0;
    }

    const safeDelay = delayMs > 0 ? delayMs : 0;
    const due = ts + safeDelay;
    let dueTick = Math.floor((due - this._ep) / TICK_MS);
    if (dueTick < this._ct) dueTick = this._ct;

    const slot = this._f.pop() ?? this._ns++;
    const g = (((this._g[slot] ?? 0) + 1) >>> 0) || 1;
    this._g[slot] = g;

    const handle = g * SLOT_STRIDE + slot;
    this._h[slot] = handle;
    this._d[slot] = due;
    this._c[slot] = onDeadline as DeadlineCallback;
    this._a[slot] = arg;
    this._ac += 1;

    (this._w[dueTick & WHEEL_MASK] ??= []).push(handle);
    this._maybeArm(due, safeDelay, ts);
    return handle;
  }

  cancelId(handle: number): void {
    if (handle <= 0) return;
    const slot = handle & SLOT_MASK;
    const handles = this._h;
    if (handles[slot] !== handle) return;
    handles[slot] = 0;
    this._c[slot] = undefined;
    this._a[slot] = undefined;
    this._f.push(slot);
    this._ac -= 1;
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
