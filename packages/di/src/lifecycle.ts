import { DIError } from './errors.js';
import type { Constructor, OnInit, OnRequestEnd, OnShutdown, ShutdownOptions } from './types.js';

const SYM_DISPOSE: typeof Symbol.dispose | undefined =
  typeof Symbol !== 'undefined' && 'dispose' in Symbol ? Symbol.dispose : undefined;

const SYM_ASYNC_DISPOSE: typeof Symbol.asyncDispose | undefined =
  typeof Symbol !== 'undefined' && 'asyncDispose' in Symbol ? Symbol.asyncDispose : undefined;

const NATIVE_IS_ERROR: ((value: unknown) => value is Error) | undefined =
  typeof (Error as { isError?: unknown }).isError === 'function'
    ? (Error as unknown as { isError: (value: unknown) => value is Error }).isError
    : undefined;

function toError(err: unknown): Error {
  if (NATIVE_IS_ERROR !== undefined) {
    return NATIVE_IS_ERROR(err) ? err : new Error(String(err));
  }
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Thrown (and collected in `shutdown()`'s returned `Error[]`) when a service's
 * `onShutdown()` hook exceeds the configured `ShutdownOptions.timeout` budget (RFC-022).
 */
export class TeardownTimeoutError extends DIError {
  readonly serviceName: string;
  readonly timeoutMs: number;

  constructor(serviceName: string, timeoutMs: number) {
    super(
      `Shutdown hook for "${serviceName}" timed out after ${String(timeoutMs)}ms.`,
      'DI_TEARDOWN_TIMEOUT',
    );
    this.name = 'TeardownTimeoutError';
    this.serviceName = serviceName;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Duck-typed runtime guard for `OnInit` (RFC-009).
 */
export function isOnInit(value: unknown): value is OnInit {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { onInit?: unknown }).onInit === 'function'
  );
}

/**
 * Duck-typed runtime guard for `OnShutdown` (RFC-009).
 */
export function isOnShutdown(value: unknown): value is OnShutdown {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { onShutdown?: unknown }).onShutdown === 'function'
  );
}

/**
 * Duck-typed runtime guard for `OnRequestEnd` (v4.2).
 */
export function isOnRequestEnd(value: unknown): value is OnRequestEnd {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { onRequestEnd?: unknown }).onRequestEnd === 'function'
  );
}

/**
 * Boot-time prototype check for `OnRequestEnd` OR ES2025/2026 `[Symbol.dispose]` /
 * `[Symbol.asyncDispose]` so routes with zero disposable request-scoped classes
 * pay 0 ns hot-path overhead.
 */
export function hasPrototypeOnRequestEnd(ctor: Constructor): boolean {
  const proto = (ctor as { prototype?: Record<PropertyKey, unknown> | undefined }).prototype;
  if (proto === undefined) return false;
  if (typeof proto.onRequestEnd === 'function') return true;
  if (SYM_ASYNC_DISPOSE !== undefined && typeof proto[SYM_ASYNC_DISPOSE] === 'function') return true;
  if (SYM_DISPOSE !== undefined && typeof proto[SYM_DISPOSE] === 'function') return true;
  return false;
}

/**
 * Boot-time classification of a class prototype's exact disposal method
 * so the 1-disposer fast path invokes the exact method with zero runtime sniffing.
 */
export function getPrototypeDisposerKind(
  ctor: Constructor,
): 'onRequestEnd' | 'asyncDispose' | 'dispose' | 'none' {
  const proto = (ctor as { prototype?: Record<PropertyKey, unknown> | undefined }).prototype;
  if (proto === undefined) return 'none';
  if (typeof proto.onRequestEnd === 'function') return 'onRequestEnd';
  if (SYM_ASYNC_DISPOSE !== undefined && typeof proto[SYM_ASYNC_DISPOSE] === 'function') {
    return 'asyncDispose';
  }
  if (SYM_DISPOSE !== undefined && typeof proto[SYM_DISPOSE] === 'function') return 'dispose';
  return 'none';
}

function invokeAnyRequestDisposer(inst: unknown): unknown {
  if (inst === null || (typeof inst !== 'object' && typeof inst !== 'function')) {
    return undefined;
  }
  const obj = inst as Record<PropertyKey, unknown>;
  if (typeof obj.onRequestEnd === 'function') {
    return (obj.onRequestEnd as () => unknown).call(inst);
  }
  if (SYM_ASYNC_DISPOSE !== undefined && typeof obj[SYM_ASYNC_DISPOSE] === 'function') {
    return (obj[SYM_ASYNC_DISPOSE] as () => unknown).call(inst);
  }
  if (SYM_DISPOSE !== undefined && typeof obj[SYM_DISPOSE] === 'function') {
    return (obj[SYM_DISPOSE] as () => unknown).call(inst);
  }
  return undefined;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if (typeof value === 'object' && value !== null) {
    return (
      (value as { then?: unknown }).then !== undefined &&
      typeof (value as { then?: unknown }).then === 'function'
    );
  }
  if (typeof value === 'function') {
    return typeof (value as { then?: unknown }).then === 'function';
  }
  return false;
}

export const DISPOSED_SLOT_ARRAYS = new WeakSet<unknown[]>();

const TRANSIENT_DISPOSABLES = new WeakMap<unknown[], unknown[]>();

export function trackTransientDisposable(slots: unknown[] | undefined, instance: unknown): void {
  if (!Array.isArray(slots)) return;
  let list = TRANSIENT_DISPOSABLES.get(slots);
  if (!list) {
    list = [];
    TRANSIENT_DISPOSABLES.set(slots, list);
  }
  list.push(instance);
}

export function trackDynamicTransientDisposable(
  slots: unknown[] | undefined,
  instance: unknown,
): void {
  if (!Array.isArray(slots) || !hasAnyRequestDisposer(instance)) return;
  trackTransientDisposable(slots, instance);
}

export function hasAnyRequestDisposer(inst: unknown): boolean {
  if (inst === null || (typeof inst !== 'object' && typeof inst !== 'function')) {
    return false;
  }
  const obj = inst as Record<PropertyKey, unknown>;
  if (typeof obj.onRequestEnd === 'function') return true;
  if (SYM_ASYNC_DISPOSE !== undefined && typeof obj[SYM_ASYNC_DISPOSE] === 'function') return true;
  if (SYM_DISPOSE !== undefined && typeof obj[SYM_DISPOSE] === 'function') return true;
  return false;
}

export function combineWithPrimaryError(primaryError: unknown, disposalError: unknown): unknown {
  if (typeof SuppressedError === 'function') {
    return new SuppressedError(
      disposalError,
      primaryError,
      'Resource disposal failed after handler error',
    );
  }
  const primary = toError(primaryError);
  Object.assign(primary, { suppressed: disposalError });
  return primary;
}

function finalizeDisposalErrors(
  errors: unknown[] | undefined,
  onDisposalError?: (error: Error) => void,
): void {
  if (!errors || errors.length === 0) return;
  const combined =
    errors.length === 1
      ? errors[0]
      : new AggregateError(errors, `${String(errors.length)} request disposal hooks failed`);
  if (onDisposalError) {
    onDisposalError(toError(combined));
    return;
  }
  throw combined;
}

function finishSingleAsyncDisposal(
  pending: PromiseLike<unknown>,
  onDisposalError?: (error: Error) => void,
): Promise<void> {
  return (async () => {
    try {
      await pending;
    } catch (err) {
      if (onDisposalError) {
        onDisposalError(toError(err));
        return;
      }
      throw err;
    }
  })();
}

function handleSingleSyncDisposalError(
  err: unknown,
  onDisposalError?: (error: Error) => void,
): undefined {
  if (onDisposalError) {
    onDisposalError(toError(err));
    return undefined;
  }
  throw err;
}

async function continueDisposeSecond(
  pendingFirst: PromiseLike<unknown>,
  slots: unknown[],
  s1: number,
  uninitializedSentinel: symbol,
  resolvingSentinel: symbol,
  initialErrors: unknown[] | undefined,
  onDisposalError?: (error: Error) => void,
): Promise<void> {
  let errors = initialErrors;
  try {
    await pendingFirst;
  } catch (err) {
    (errors ??= []).push(err);
  }
  const inst1 = slots[s1];
  if (inst1 !== uninitializedSentinel && inst1 !== resolvingSentinel) {
    slots[s1] = uninitializedSentinel;
    try {
      const res1 = invokeAnyRequestDisposer(inst1);
      if (res1 !== undefined && isPromiseLike(res1)) {
        await res1;
      }
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  finalizeDisposalErrors(errors, onDisposalError);
}

async function drainTransientAsync(
  transients: unknown[],
  startIndex: number,
  pending: PromiseLike<unknown> | undefined,
  initialErrors: unknown[] | undefined,
  onDisposalError?: (error: Error) => void,
): Promise<void> {
  let errors = initialErrors;
  if (pending !== undefined) {
    try {
      await pending;
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  for (let i = startIndex - 1; i >= 0; i--) {
    const inst = transients[i];
    try {
      const res = invokeAnyRequestDisposer(inst);
      if (res !== undefined && isPromiseLike(res)) {
        await res;
      }
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  finalizeDisposalErrors(errors, onDisposalError);
}

function drainTransientSyncFirst(
  slots: unknown[],
  initialErrors: unknown[] | undefined,
  onDisposalError?: (error: Error) => void,
): void | Promise<void> {
  const transients = TRANSIENT_DISPOSABLES.get(slots);
  if (!transients || transients.length === 0) {
    finalizeDisposalErrors(initialErrors, onDisposalError);
    return undefined;
  }
  TRANSIENT_DISPOSABLES.delete(slots);
  let errors = initialErrors;
  for (let i = transients.length - 1; i >= 0; i--) {
    const inst = transients[i];
    try {
      const res = invokeAnyRequestDisposer(inst);
      if (res !== undefined && isPromiseLike(res)) {
        return drainTransientAsync(transients, i, res, errors, onDisposalError);
      }
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  finalizeDisposalErrors(errors, onDisposalError);
  return undefined;
}

async function continueDisposeAsync(
  slots: unknown[],
  disposableSlotIds: ArrayLike<number>,
  startIndex: number,
  pending: PromiseLike<unknown>,
  uninitializedSentinel: symbol,
  resolvingSentinel: symbol,
  initialErrors: unknown[] | undefined,
  onDisposalError?: (error: Error) => void,
  hasTransients = false,
): Promise<void> {
  let errors = initialErrors;
  try {
    await pending;
  } catch (err) {
    (errors ??= []).push(err);
  }

  for (let i = startIndex + 1; i < disposableSlotIds.length; i++) {
    const slotId = disposableSlotIds[i]!;
    const inst = slots[slotId];
    if (inst === uninitializedSentinel || inst === resolvingSentinel) {
      continue;
    }
    slots[slotId] = uninitializedSentinel;
    try {
      const res = invokeAnyRequestDisposer(inst);
      if (res !== undefined && isPromiseLike(res)) {
        await res;
      }
    } catch (err) {
      (errors ??= []).push(err);
    }
  }

  if (hasTransients) {
    const transients = TRANSIENT_DISPOSABLES.get(slots);
    if (transients && transients.length > 0) {
      TRANSIENT_DISPOSABLES.delete(slots);
      return drainTransientAsync(transients, transients.length, undefined, errors, onDisposalError);
    }
  }
  finalizeDisposalErrors(errors, onDisposalError);
}

/**
 * Sync-first, zero-allocation reverse-topological request-slot disposer.
 * Iterates a precomputed flat packed `Int32Array` (16 slot IDs per 64-byte L1 cache line),
 * clears each disposed slot (`slots[id] = uninitializedSentinel`) for idempotency and
 * immediate GC/RSS reclamation, and supports `OnRequestEnd`, `[Symbol.dispose]`, and `[Symbol.asyncDispose]`.
 */
export function disposeSlotsInOrder(
  slots: unknown[],
  disposableSlotIds: ArrayLike<number>,
  uninitializedSentinel: symbol,
  resolvingSentinel: symbol,
  onDisposalError?: (error: Error) => void,
  hasTransients = false,
): void | Promise<void> {
  const len = disposableSlotIds.length;
  let errors: unknown[] | undefined;
  for (let i = 0; i < len; i++) {
    const slotId = disposableSlotIds[i]!;
    const inst = slots[slotId];
    if (inst === uninitializedSentinel || inst === resolvingSentinel) {
      continue;
    }
    slots[slotId] = uninitializedSentinel;
    try {
      const res = invokeAnyRequestDisposer(inst);
      if (res !== undefined && isPromiseLike(res)) {
        return continueDisposeAsync(
          slots,
          disposableSlotIds,
          i,
          res,
          uninitializedSentinel,
          resolvingSentinel,
          errors,
          onDisposalError,
          hasTransients,
        );
      }
    } catch (err) {
      (errors ??= []).push(err);
    }
  }
  if (hasTransients) {
    return drainTransientSyncFirst(slots, errors, onDisposalError);
  }
  finalizeDisposalErrors(errors, onDisposalError);
  return undefined;
}

const NOOP_DISPOSER = (): void => undefined;

/**
 * Boot-specializes request-slot disposal for 0, 1, 2, or N disposers:
 * - 0 disposers: shared `NOOP_DISPOSER`
 * - 1 disposer: zero loop, zero array indirection, idempotent slot clearing on the same L1 cache line
 * - 2 disposers: unrolled reverse-topo pair, zero loop, idempotent slot clearing
 * - 3+ disposers: dense `Int32Array` (16 slot IDs per 64-byte L1 cache line)
 */
export function compileSlotDisposer(
  disposableSlotIds: readonly number[],
  disposableKinds: readonly ('onRequestEnd' | 'asyncDispose' | 'dispose' | 'dynamic')[],
  uninitializedSentinel: symbol,
  resolvingSentinel: symbol,
  hasDelayedCycles: boolean,
  onDisposalError?: (error: Error) => void,
  hasTransients = false,
): (slots: unknown[]) => void | Promise<void> {
  const count = disposableSlotIds.length;
  if (count === 0) {
    if (!hasTransients) {
      return NOOP_DISPOSER;
    }
    return (slots: unknown[]): void | Promise<void> =>
      drainTransientSyncFirst(slots, undefined, onDisposalError);
  }

  if (count === 1 && !hasTransients) {
    const s0 = disposableSlotIds[0]!;
    const kind0 = disposableKinds[0] ?? 'dynamic';
    if (kind0 === 'onRequestEnd' && !hasDelayedCycles) {
      return (slots: unknown[]): void | Promise<void> => {
        const inst = slots[s0];
        if (inst === uninitializedSentinel || inst === null || typeof inst !== 'object') {
          return undefined;
        }
        slots[s0] = uninitializedSentinel;
        try {
          const res = (inst as OnRequestEnd).onRequestEnd();
          if (res !== undefined && isPromiseLike(res)) {
            return finishSingleAsyncDisposal(res, onDisposalError);
          }
        } catch (err) {
          handleSingleSyncDisposalError(err, onDisposalError);
          return undefined;
        }
        return undefined;
      };
    }
    if (kind0 === 'dispose' && SYM_DISPOSE !== undefined && !hasDelayedCycles) {
      return (slots: unknown[]): void | Promise<void> => {
        const inst = slots[s0];
        if (inst === uninitializedSentinel || inst === null || typeof inst !== 'object') {
          return undefined;
        }
        slots[s0] = uninitializedSentinel;
        try {
          (inst as Disposable)[Symbol.dispose]();
        } catch (err) {
          handleSingleSyncDisposalError(err, onDisposalError);
          return undefined;
        }
        return undefined;
      };
    }
    if (kind0 === 'asyncDispose' && SYM_ASYNC_DISPOSE !== undefined && !hasDelayedCycles) {
      return (slots: unknown[]): void | Promise<void> => {
        const inst = slots[s0];
        if (inst === uninitializedSentinel || inst === null || typeof inst !== 'object') {
          return undefined;
        }
        slots[s0] = uninitializedSentinel;
        try {
          const res: unknown = (inst as AsyncDisposable)[Symbol.asyncDispose]();
          if (res !== undefined && isPromiseLike(res)) {
            return finishSingleAsyncDisposal(res, onDisposalError);
          }
        } catch (err) {
          handleSingleSyncDisposalError(err, onDisposalError);
          return undefined;
        }
        return undefined;
      };
    }
    return (slots: unknown[]): void | Promise<void> => {
      const inst = slots[s0];
      if (inst === uninitializedSentinel || inst === resolvingSentinel) {
        return undefined;
      }
      slots[s0] = uninitializedSentinel;
      try {
        const res = invokeAnyRequestDisposer(inst);
        if (res !== undefined && isPromiseLike(res)) {
          return finishSingleAsyncDisposal(res, onDisposalError);
        }
      } catch (err) {
        handleSingleSyncDisposalError(err, onDisposalError);
        return undefined;
      }
      return undefined;
    };
  }

  if (count === 2 && !hasTransients) {
    const s0 = disposableSlotIds[0]!;
    const s1 = disposableSlotIds[1]!;
    return (slots: unknown[]): void | Promise<void> => {
      let errors: unknown[] | undefined;
      const inst0 = slots[s0];
      if (inst0 !== uninitializedSentinel && inst0 !== resolvingSentinel) {
        slots[s0] = uninitializedSentinel;
        try {
          const res0 = invokeAnyRequestDisposer(inst0);
          if (res0 !== undefined && isPromiseLike(res0)) {
            return continueDisposeSecond(
              res0,
              slots,
              s1,
              uninitializedSentinel,
              resolvingSentinel,
              errors,
              onDisposalError,
            );
          }
        } catch (err) {
          (errors ??= []).push(err);
        }
      }
      const inst1 = slots[s1];
      if (inst1 !== uninitializedSentinel && inst1 !== resolvingSentinel) {
        slots[s1] = uninitializedSentinel;
        try {
          const res1 = invokeAnyRequestDisposer(inst1);
          if (res1 !== undefined && isPromiseLike(res1)) {
            if (!errors) {
              return finishSingleAsyncDisposal(res1, onDisposalError);
            }
            return (async () => {
              try {
                await res1;
              } catch (err) {
                errors.push(err);
              }
              finalizeDisposalErrors(errors, onDisposalError);
            })();
          }
        } catch (err) {
          (errors ??= []).push(err);
        }
      }
      finalizeDisposalErrors(errors, onDisposalError);
      return undefined;
    };
  }

  const packedIds = new Int32Array(disposableSlotIds);
  return (slots: unknown[]): void | Promise<void> =>
    disposeSlotsInOrder(
      slots,
      packedIds,
      uninitializedSentinel,
      resolvingSentinel,
      onDisposalError,
      hasTransients,
    );
}

function describeInstance(instance: unknown): string {
  if (instance && typeof instance === 'object') {
    const ctor = (instance as { constructor?: { name?: string } }).constructor;
    if (ctor?.name && ctor.name !== 'Object') return ctor.name;
  }
  return '<AnonymousService>';
}

/**
 * Runs `onInit()` hooks in strict topological dependency order (deduplicated).
 */
export async function runInitHooks(orderedSingletons: readonly unknown[]): Promise<void> {
  const seen = new Set<unknown>();
  for (const instance of orderedSingletons) {
    if (seen.has(instance)) continue;
    seen.add(instance);
    if (isOnInit(instance)) {
      await instance.onInit();
    }
  }
}

interface TimerGlobals {
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (id: unknown) => void;
}

/**
 * Runs `onShutdown()` hooks in reverse topological order with per-hook error
 * isolation and optional bounded timeout racing (RFC-022).
 * Never aborts remaining hooks when one throws or hangs.
 */
export async function runShutdownHooks(
  orderedSingletons: readonly unknown[],
  options?: ShutdownOptions,
): Promise<Error[]> {
  const seen = new Set<unknown>();
  const hooks: { name: string; instance: OnShutdown }[] = [];

  for (let i = orderedSingletons.length - 1; i >= 0; i--) {
    const instance = orderedSingletons[i];
    if (seen.has(instance)) continue;
    seen.add(instance);
    if (isOnShutdown(instance)) {
      hooks.push({ name: describeInstance(instance), instance });
    }
  }

  if (hooks.length === 0) {
    return [];
  }

  const errors: Error[] = [];
  const timeout = options?.timeout;
  const timers = globalThis as unknown as TimerGlobals;
  const hasTimeout =
    typeof timeout === 'number' &&
    Number.isFinite(timeout) &&
    timeout > 0 &&
    typeof timers.setTimeout === 'function';
  const deadline = hasTimeout ? Date.now() + timeout : 0;

  for (const { name, instance } of hooks) {
    if (!hasTimeout) {
      try {
        await instance.onShutdown();
      } catch (err) {
        errors.push(toError(err));
      }
      continue;
    }

    const remaining = Math.max(1, deadline - Date.now());
    let timerId: unknown;
    try {
      await Promise.race([
        Promise.resolve().then(() => instance.onShutdown()),
        new Promise<never>((_resolve, reject) => {
          timerId = timers.setTimeout!(() => {
            reject(new TeardownTimeoutError(name, timeout));
          }, remaining);
        }),
      ]);
    } catch (err) {
      errors.push(toError(err));
    } finally {
      if (timerId !== undefined && typeof timers.clearTimeout === 'function') {
        timers.clearTimeout(timerId);
      }
    }
  }

  return errors;
}
