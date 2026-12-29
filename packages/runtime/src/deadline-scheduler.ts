const TICK_MS = 10;
const WHEEL_SIZE = 1024;
const WHEEL_MASK = WHEEL_SIZE - 1;
const IDLE_WINDOW_MS = 100;
const SLOT_BITS = 17;
const MAX_SLOTS = 1 << SLOT_BITS;
const SLOT_MASK = MAX_SLOTS - 1;
const GEN_MASK = 0xfff;
const INIT_CAP = 256;
const defaultClock: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? () => performance.now()
    : () => Date.now();

export interface DeadlineRegistration {
  cancel(): void;
}

export interface DeadlineSchedulerOptions {
  now?: () => number;
  onError?: (error: unknown) => void;
}

type TimerHandle = ReturnType<typeof setTimeout>;
type DeadlineCallback = (arg: unknown) => void;

// Stride-4 Int32Array [handle, bucketIdx, prevSlot, nextSlot] keeps all wheel links in one cache line.
const W_HANDLE = 0;
const W_BUCKET = 1;
const W_PREV = 2;
const W_NEXT = 3;
const FIFO_BUCKET = -2;

function unrefTimer(h: TimerHandle): void {
  const u = (h as unknown as { unref?: () => void }).unref;
  if (typeof u === 'function') u.call(h);
}

export class DeadlineScheduler {
  private readonly _nw: () => number;
  private readonly _onError: ((error: unknown) => void) | undefined;
  private _bh: Int32Array | undefined = undefined;
  private _cap = INIT_CAP;
  private _w32: Int32Array | undefined = undefined;
  private _d: Float64Array | undefined = undefined;
  private readonly _c: (DeadlineCallback | undefined)[] = [];
  private readonly _a: unknown[] = [];
  private readonly _fq: unknown[] = [];
  private _freeHead = -1;
  private _fh = -1;
  private _ft = -1;
  private _wc = 0;
  private _dd = -1;
  private _lf = -Infinity;
  private _ns = 0;
  private _onDrained: (() => void) | undefined = undefined;
  private _ac = 0;
  private _ep = 0;
  private _ct = 0;
  private _tm: TimerHandle | undefined = undefined;
  private _au = 0;
  private _minDueMs = Infinity;
  private _retiring = false;
  private readonly _ot = (): void => {
    this._tick();
  };

  constructor(options: DeadlineSchedulerOptions = {}) {
    this._nw = options.now ?? defaultClock;
    this._onError = options.onError;
  }

  get activeCount(): number {
    return this._ac;
  }

  private _ensureWheel(): void {
    this._bh = new Int32Array(WHEEL_SIZE).fill(-1);
    this._w32 = new Int32Array(INIT_CAP << 2);
    this._d = new Float64Array(INIT_CAP);
  }

  private _growSlots(): void {
    // ax-allow: web-spec
    if (this._cap >= MAX_SLOTS) throw new RangeError('Deadline capacity exceeded');
    const nextCap = this._cap << 1;
    const w32 = new Int32Array(nextCap << 2);
    w32.set(this._w32!);
    this._w32 = w32;
    const d = new Float64Array(nextCap);
    d.set(this._d!);
    this._d = d;
    this._cap = nextCap;
  }

  private _resetFifo(): void {
    this._fh = -1;
    this._ft = -1;
    this._dd = -1;
    this._lf = -Infinity;
  }

  private _releaseSlot(slot: number): void {
    const w32 = this._w32!;
    const bOff = slot << 2;
    const bIdx = w32[bOff + W_BUCKET]!;
    if (bIdx !== -1) {
      const pv = w32[bOff + W_PREV]!;
      const nx = w32[bOff + W_NEXT]!;
      if (pv !== -1) w32[(pv << 2) + W_NEXT] = nx;
      else if (bIdx === FIFO_BUCKET) this._fh = nx;
      else this._bh![bIdx] = nx;
      if (nx !== -1) w32[(nx << 2) + W_PREV] = pv;
      else if (bIdx === FIFO_BUCKET) this._ft = pv;
      if (bIdx >= 0) this._wc -= 1;
      w32[bOff + W_BUCKET] = -1;
    }
    w32[bOff + W_HANDLE] = -((w32[bOff + W_HANDLE]! >>> SLOT_BITS) & GEN_MASK);
    this._c[slot] = undefined;
    this._a[slot] = undefined;
    w32[bOff + W_NEXT] = this._freeHead;
    this._freeHead = slot;
    this._ac -= 1;
    if (this._ac === 0) {
      this._minDueMs = Infinity;
      this._resetFifo();
      if (this._retiring) this.dispose();
    } else if (this._wc === 0) {
      this._minDueMs = this._fh !== -1 ? this._d![this._fh]! : Infinity;
    } else if (this._d !== undefined && this._d[slot] === this._minDueMs) {
      this._minDueMs = Number.NaN;
    }
  }

  private _maybeArm(targetMs: number, delayMs: number, nowMs: number): void {
    if (this._tm !== undefined && targetMs >= this._au) return;
    if (this._tm !== undefined) clearTimeout(this._tm);
    const win = delayMs < IDLE_WINDOW_MS ? (delayMs > 0 ? delayMs : 0) : IDLE_WINDOW_MS;
    this._au = nowMs + win;
    const h = setTimeout(this._ot, win);
    unrefTimer(h);
    this._tm = h;
  }

  private _tick(): void {
    this._tm = undefined;
    const bh = this._bh;
    const w32 = this._w32;
    const dueMs = this._d;
    if (bh === undefined || w32 === undefined || dueMs === undefined) {
      this._au = 0;
      return;
    }
    const cbs = this._c;
    const args = this._a;
    const fireQ = this._fq;
    const nw = this._nw;
    const nowMs = nw();
    let targetTick = Math.floor((nowMs - this._ep) / TICK_MS);
    if (targetTick < this._ct) targetTick = this._ct;

    const span = targetTick - this._ct;
    const steps = span >= WHEEL_SIZE ? WHEEL_SIZE : span + 1;
    const start = span >= WHEEL_SIZE ? 0 : this._ct;
    fireQ.length = 0;

    if (!(this._minDueMs > nowMs)) {
      let fs = this._fh;
      while (fs !== -1 && dueMs[fs]! <= nowMs) {
        fireQ.push(fs, w32[(fs << 2) + W_HANDLE]!);
        fs = w32[(fs << 2) + W_NEXT]!;
      }
      if (this._wc > 0) {
        for (let k = 0; k < steps; k++) {
          let s = bh[(start + k) & WHEEL_MASK]!;
          while (s !== -1) {
            const nx = w32[(s << 2) + W_NEXT]!;
            if (dueMs[s]! <= nowMs) {
              fireQ.push(s, w32[(s << 2) + W_HANDLE]!);
            }
            s = nx;
          }
        }
      }
    }
    this._ct = targetTick;

    let firstErr: unknown;
    let hasErr = false;
    let extraErrs: unknown[] | undefined;
    const qLen = fireQ.length;
    try {
      for (let i = 0; i < qLen; i += 2) {
        const slot = fireQ[i] as number;
        const handle = fireQ[i + 1] as number;
        const cb = cbs[slot];
        const arg = args[slot];
        if (w32[(slot << 2) + W_HANDLE] !== handle || cb === undefined) continue;
        try {
          cb(arg);
        } catch (err) {
          if (!hasErr) {
            firstErr = err;
            hasErr = true;
          } else {
            (extraErrs ??= [firstErr]).push(err);
          }
        } finally {
          if (w32[(slot << 2) + W_HANDLE] === handle) this._releaseSlot(slot);
        }
      }
    } finally {
      fireQ.length = 0;
      if (this._ac > 0) {
        const endNow = nw();
        const fd = this._fh !== -1 ? dueMs[this._fh]! : Infinity;
        let nextWake = endNow + IDLE_WINDOW_MS;
        if (fd < nextWake) nextWake = fd;
        if (this._wc === 0) {
          this._minDueMs = fd;
        } else {
          const endTick = Math.floor((endNow - this._ep) / TICK_MS);
          const scanTick = this._ct;
          const fullScan = Number.isNaN(this._minDueMs);
          if (fullScan || !(this._minDueMs > nextWake)) {
            let minDue = fd;
            const spanLimit = Math.min(WHEEL_SIZE, Math.max(0, endTick - scanTick) + 11);
            for (let off = 0, limit = fullScan ? WHEEL_SIZE : spanLimit; off < limit; off++) {
              let s = bh[fullScan ? off : (scanTick + off) & WHEEL_MASK]!;
              while (s !== -1) {
                const d = dueMs[s]!;
                if (d < minDue) minDue = d;
                if (d < nextWake) nextWake = d;
                s = w32[(s << 2) + W_NEXT]!;
              }
            }
            if (fullScan) this._minDueMs = minDue;
          }
        }
        this._maybeArm(nextWake, nextWake - endNow, endNow);
      } else {
        this._au = 0;
      }
    }
    if (hasErr) {
      const onError = this._onError;
      const count = extraErrs !== undefined ? extraErrs.length : 1;
      for (let i = 0; i < count; i++) {
        const err = extraErrs !== undefined ? extraErrs[i] : firstErr;
        if (onError !== undefined) {
          try {
            onError(err);
          } catch (sinkErr) {
            console.error('[nextrush] DeadlineScheduler onError handler threw:', sinkErr);
          }
        } else {
          console.error('[nextrush] DeadlineScheduler callback threw:', err);
        }
      }
    }
  }

  tryRegisterArg<T>(delayMs: number, onDeadline: (arg: T) => void, arg: T): number {
    if (this._freeHead === -1 && this._ns >= this._cap && this._cap >= MAX_SLOTS) {
      return -1;
    }
    return this.registerArg(delayMs, onDeadline, arg);
  }

  registerArg<T>(delayMs: number, onDeadline: (arg: T) => void, arg: T): number {
    if (this._bh === undefined) this._ensureWheel();
    const w32 = this._w32!;
    const bh = this._bh!;
    const safeDelay = delayMs > 0 ? delayMs : 0;
    const ts = this._nw();
    if (this._ac === 0) {
      this._ep = ts;
      this._ct = 0;
      this._dd = safeDelay;
      this._lf = -Infinity;
    }

    const due = ts + safeDelay;
    let slot = this._freeHead;
    if (slot !== -1) {
      this._freeHead = w32[(slot << 2) + W_NEXT]!;
    } else {
      slot = this._ns;
      if (slot >= this._cap) this._growSlots();
      this._ns = slot + 1;
    }

    const w32After = this._w32!;
    const bOff = slot << 2;
    const g = ((-w32After[bOff + W_HANDLE]! + 1) & GEN_MASK) || 1;
    const handle = (g << SLOT_BITS) | slot;
    w32After[bOff + W_HANDLE] = handle;
    this._d![slot] = due;
    if (due < this._minDueMs) this._minDueMs = due;
    this._c[slot] = onDeadline as DeadlineCallback;
    this._a[slot] = arg;
    this._ac += 1;

    if (safeDelay === this._dd && due >= this._lf) {
      const tail = this._ft;
      w32After[bOff + W_BUCKET] = FIFO_BUCKET;
      w32After[bOff + W_PREV] = tail;
      w32After[bOff + W_NEXT] = -1;
      if (tail !== -1) w32After[(tail << 2) + W_NEXT] = slot;
      else this._fh = slot;
      this._ft = slot;
      this._lf = due;
    } else {
      let dueTick = Math.floor((due - this._ep) / TICK_MS);
      if (dueTick < this._ct) dueTick = this._ct;
      const bIdx = dueTick & WHEEL_MASK;
      const prevHead = bh[bIdx]!;
      w32After[bOff + W_BUCKET] = bIdx;
      w32After[bOff + W_PREV] = -1;
      w32After[bOff + W_NEXT] = prevHead;
      if (prevHead !== -1) w32After[(prevHead << 2) + W_PREV] = slot;
      bh[bIdx] = slot;
      this._wc += 1;
    }

    this._maybeArm(due, safeDelay, ts);
    return handle;
  }

  cancelId(handle: number): void {
    if (handle <= 0 || this._w32 === undefined) return;
    const slot = handle & SLOT_MASK;
    if (slot >= this._ns || this._w32[(slot << 2) + W_HANDLE] !== handle) return;
    this._releaseSlot(slot);
  }

  retire(onDrained?: () => void): boolean {
    if (this._ac === 0) {
      this.dispose();
      onDrained?.();
      return true;
    }
    this._onDrained = onDrained;
    this._retiring = true;
    return false;
  }

  dispose(): void {
    this._retiring = false;
    const onDrained = this._onDrained;
    this._onDrained = undefined;
    if (this._tm !== undefined) {
      clearTimeout(this._tm);
      this._tm = undefined;
    }
    this._au = 0;
    this._ac = 0;
    this._wc = 0;
    this._resetFifo();
    this._minDueMs = Infinity;
    if (this._bh !== undefined) this._bh.fill(-1);
    if (this._w32 !== undefined) {
      const w32 = this._w32;
      const ns = this._ns;
      let freeHead = -1;
      for (let slot = ns - 1; slot >= 0; slot--) {
        const bOff = slot << 2;
        const raw = w32[bOff + W_HANDLE]!;
        const gen = raw > 0 ? (raw >>> SLOT_BITS) & GEN_MASK : -raw & GEN_MASK;
        w32[bOff + W_HANDLE] = -gen;
        w32[bOff + W_BUCKET] = -1;
        w32[bOff + W_PREV] = -1;
        w32[bOff + W_NEXT] = freeHead;
        freeHead = slot;
      }
      this._freeHead = freeHead;
    } else {
      this._freeHead = -1;
    }
    this._c.length = 0;
    this._a.length = 0;
    onDrained?.();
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

export const DEADLINE_CAPACITY_EXCEEDED_MESSAGE =
  'Deadline scheduler capacity exceeded; returning 503.';

export function deferMicrotasks(
  turns: number,
  isDone: () => boolean,
  run: () => void
): void {
  if (turns <= 0) {
    if (!isDone()) run();
    return;
  }
  let remaining = turns;
  const step = (): void => {
    if (isDone()) return;
    if (--remaining > 0) {
      queueMicrotask(step);
      return;
    }
    run();
  };
  queueMicrotask(step);
}
