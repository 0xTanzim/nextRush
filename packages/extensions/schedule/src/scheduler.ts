import { safeReadString } from '@nextrush/errors';
import { DOCTOR_PROVIDER, INSPECT_PROVIDER, OBSERVE_HANDLE_KEY } from '@nextrush/stage-meta';
import type { ExtensionContext, ExtensionHost, TeardownContext } from '@nextrush/types';
import { diagnose, explainJob, snapshotOf } from './ax.js';
import { buildEngine, epochSlot, readEveryMs, toInstant, type Engine, type Slot } from './engine.js';
import { duration, echo, invalidOption, oneOf, ScheduleError } from './errors.js';
import { createOccurrence, invalidMessage, isIdentifier, validateOccurrenceMessage, type Occurrence } from './occurrence.js';
import { createRunState, resolveTenant } from './tenant.js';
import type {
  ClaimFn, DispatchFn, ExecuteInput, ExplainOptions, JobOptions, ScheduleEvent, ScheduleHandler, ScheduleJobSnapshot,
  ScheduleOptions, ScheduleOutcome, ScheduleRun, Scheduler, ScheduleSnapshot, ScheduleTenant, SkipReason, TickInput,
  TriggerInput, TriggerMode, When,
} from './types.js';
import { DAY_MS, getZone, zoneOr, HOUR_MS, MINUTE_MS } from './zone.js';

export interface Clock {
  now(): number;
  setTimer(fn: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

const systemClock: Clock = {
  now: () => Date.now(),
  setTimer: (fn, delayMs) => setTimeout(fn, delayMs),
  clearTimer: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

const MAX_SLEEP_MS = MINUTE_MS;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_TTL_MS = 35 * DAY_MS;
const DRAIN_MARGIN_MS = 500;
const ID_FIX = 'Use a non-empty string of at most 128 characters without surrounding spaces or control characters.';

interface Job {
  readonly snapshot: ScheduleJobSnapshot;
  readonly engine: Engine | undefined;
  readonly handler: ScheduleHandler;
  readonly timeoutMs: number | undefined;
  readonly active: Set<string>;
  mark: number;
  due: number;
}

interface Flight {
  readonly controller: AbortController;
  readonly done: Promise<void>;
  lingering: Promise<unknown> | undefined;
}

interface Drain {
  readonly done: Promise<void>;
  readonly limit: (ms: number) => void;
  deadline: number;
}

type Source =
  | { readonly kind: 'produce'; readonly engine: Engine | undefined; readonly dispatch: DispatchFn | undefined; readonly late: boolean }
  | { readonly kind: 'consume' };

const CONSUME: Source = { kind: 'consume' };

interface ObserveHandle {
  runBackground<T>(name: string, fn: () => T): T;
}

interface Host extends ExtensionHost {
  readonly capabilities?: { get(key: symbol): unknown };
  readonly isReady?: boolean;
  readonly isDraining?: boolean;
}

export function requireObject<T extends object>(name: string, value: T | undefined): T {
  if (value === undefined) return {} as T;
  const raw: unknown = value;
  if (typeof raw !== 'object' || raw === null) throw invalidOption(name, raw, `Pass ${name} as an object.`);
  return value;
}

function optionalFn<T>(name: string, value: T | undefined): T | undefined {
  if (value !== undefined && typeof value !== 'function') throw invalidOption(name, value, `Pass ${name} as a function.`);
  return value;
}

function optionalId(name: string, value: unknown): string | undefined {
  if (value === undefined || isIdentifier(value)) return value;
  throw invalidOption(name, value, ID_FIX);
}

function readSignal(value: AbortSignal | undefined): AbortSignal | undefined {
  if (value === undefined) return undefined;
  const raw = value as Partial<AbortSignal> | null;
  if (typeof raw?.addEventListener !== 'function' || typeof raw.aborted !== 'boolean') {
    throw invalidOption('signal', value, 'Pass signal as an AbortSignal.');
  }
  return value;
}

function readTrigger(value: unknown): TriggerMode {
  if (typeof value === 'object' && value !== null) return Object.freeze({ everyMs: readEveryMs(value) });
  return oneOf('trigger', value, ['auto', 'manual'] as const, 'auto');
}

function readNeeds(value: unknown): readonly string[] | undefined {
  if (value === undefined) return undefined;
  const list: unknown[] | undefined = Array.isArray(value) ? [...(value as unknown[])] : undefined;
  if (list?.every((n) => typeof n === 'string') !== true) {
    throw invalidOption('needs', value, "Pass needs as an array of extension names, such as ['db'].");
  }
  return Object.freeze(list);
}

function codeOf(error: unknown): { code?: string } {
  const code = typeof error === 'object' && error !== null ? safeReadString(error as Record<string, unknown>, 'code') : undefined;
  return code === undefined ? {} : { code };
}

function aborted(signal: AbortSignal): ScheduleError {
  return new ScheduleError('SCHEDULE_ABORTED', 'Scheduled work was aborted before it started', { cause: signal.reason as unknown });
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw aborted(signal);
}

function claimTtl(engine: Engine | undefined, at: number): number {
  const next = engine?.find(at, 1);
  return next === undefined ? MAX_TTL_MS : Math.min(MAX_TTL_MS, next.at - at + HOUR_MS);
}

function logUnobserved(message: string, error: unknown): void {
  console.error(`[@nextrush/schedule] ${message}`, error);
}

function once(fn: () => unknown): { readonly call: () => Promise<unknown>; readonly started: () => Promise<unknown> | undefined } {
  let result: Promise<unknown> | undefined;
  return {
    call: () => {
      result ??= new Promise((resolve) => { resolve(fn()); });
      return result;
    },
    started: () => result,
  };
}

async function traced(host: Host | undefined, name: string, fn: () => unknown): Promise<unknown> {
  let handle: ObserveHandle | undefined;
  try {
    const candidate = host?.capabilities?.get(OBSERVE_HANDLE_KEY) as Partial<ObserveHandle> | null | undefined;
    if (typeof candidate?.runBackground === 'function') handle = candidate as ObserveHandle;
  } catch (error) {
    logUnobserved('could not read the observe handle', error);
  }
  if (handle === undefined) return fn();
  const run = once(fn);
  try {
    await handle.runBackground(name, run.call);
  } catch (error) {
    if (run.started() === undefined) logUnobserved('runBackground failed before running the job', error);
  }
  return run.call();
}

async function scoped(run: (tenant: ScheduleTenant | undefined, fn: () => Promise<unknown>) => unknown, tenant: ScheduleTenant | undefined, fn: () => unknown): Promise<unknown> {
  const inner = once(fn);
  const outer = once(() => run(tenant, inner.call));
  const outerResult = outer.call();
  if (inner.started() === undefined) {
    await outerResult;
    if (inner.started() === undefined) {
      throw invalidOption('tenants.run', run, 'Make tenants.run(tenant, fn) call fn() and return its result.');
    }
  }
  const [result] = await Promise.allSettled([inner.call(), outerResult]);
  if (result.status === 'rejected') throw result.reason;
  return outerResult;
}

export function buildScheduler(input: ScheduleOptions | undefined, clock: Clock): Scheduler {
  const options = requireObject('options', input);
  const tz = zoneOr(options.tz, 'UTC').id;
  const mode = readTrigger(options.trigger);
  const heartbeat = typeof mode === 'object' ? mode.everyMs : MINUTE_MS;
  const tolerance = Math.max(MINUTE_MS, heartbeat);
  const claim: ClaimFn | undefined = optionalFn('claim', options.claim);
  const dispatch: DispatchFn | undefined = optionalFn('dispatch', options.dispatch);
  const onEvent = optionalFn('onEvent', options.onEvent);
  const tenants = options.tenants;
  if (tenants !== undefined) {
    requireObject('tenants', tenants);
    const resolve: unknown = Reflect.get(tenants, 'resolve');
    if (typeof resolve !== 'function') throw invalidOption('tenants.resolve', resolve, 'Pass tenants.resolve as a function.');
    optionalFn('tenants.run', tenants.run);
  }
  const needs = readNeeds(options.needs);
  const drainTimeoutMs = options.drainTimeoutMs === undefined ? 10_000 : duration('drainTimeoutMs', options.drainTimeoutMs, 0, MAX_TIMER_MS);
  const base: Omit<ScheduleSnapshot, 'jobs'> = Object.freeze({
    tz,
    trigger: mode,
    seams: Object.freeze({ claim: claim !== undefined, dispatch: dispatch !== undefined, tenants: tenants !== undefined }),
  });

  const jobs = new Map<string, Job>();
  const flights = new Set<Flight>();
  let phase: 'idle' | 'running' | 'stopped' | 'destroyed' = 'idle';
  let host: Host | undefined;
  let contested = false;
  let timer: unknown;
  let draining: Drain | undefined;

  const emit = (event: ScheduleEvent): void => {
    if (onEvent === undefined) return;
    try {
      const listener: (event: ScheduleEvent) => unknown = onEvent;
      const result = listener(event);
      if (result instanceof Promise) result.catch((error: unknown) => { { logUnobserved('onEvent failed', error); } });
    } catch (error) {
      logUnobserved('onEvent failed', error);
    }
  };

  const admit = (): void => {
    if (phase === 'stopped' || phase === 'destroyed') {
      throw new ScheduleError('SCHEDULE_STOPPED', `Scheduler is ${phase}`, phase === 'stopped' ? { fix: 'Call schedule.start() to accept work again.' } : {});
    }
  };

  const lookup = (name: string): Job => {
    const job = jobs.get(name);
    if (job === undefined) throw new ScheduleError('SCHEDULE_UNKNOWN_JOB', `Unknown job ${echo(name)}`);
    return job;
  };

  const invoke = (job: Job, run: ScheduleRun, tenant: ScheduleTenant | undefined): Promise<unknown> => {
    const body = (): unknown => job.handler(run);
    const scope = tenants?.run;
    return traced(host, `schedule.${run.job}`, scope === undefined ? body : () => scoped((t, fn) => scope.call(tenants, t, fn), tenant, body));
  };

  const execute = async (job: Job, o: Occurrence, flight: Flight): Promise<ScheduleOutcome> => {
    const { signal } = flight.controller;
    let tenant: ScheduleTenant | undefined;
    if (o.tenantId !== undefined && tenants !== undefined) {
      tenant = await resolveTenant(tenants, o.tenantId, signal);
      if (tenant === undefined) return { status: 'skipped', id: o.id, reason: 'tenant-inactive' };
      throwIfAborted(signal);
    }
    const run: ScheduleRun = { ...o, signal, state: createRunState(tenant) };
    const work = invoke(job, run, tenant);
    if (job.timeoutMs === undefined) {
      await work;
      return { status: 'completed', id: o.id };
    }
    const limit = job.timeoutMs;
    let handle: unknown;
    const expired = new Promise<never>((_resolve, reject) => {
      handle = clock.setTimer(() => {
        const error = new ScheduleError('SCHEDULE_TIMEOUT', `Job ${echo(o.job)} exceeded ${String(limit)}ms`);
        reject(error);
        flight.controller.abort(error);
      }, limit);
    });
    flight.lingering = work;
    try {
      await Promise.race<unknown>([expired, work]);
    } finally {
      clock.clearTimer(handle);
    }
    return { status: 'completed', id: o.id };
  };

  const pipeline = async (job: Job, o: Occurrence, source: Source, outer: AbortSignal | undefined): Promise<ScheduleOutcome> => {
    const skip = (reason: SkipReason): ScheduleOutcome => ({ status: 'skipped', id: o.id, reason });
    const guard = source.kind === 'produce' && source.dispatch === undefined && job.snapshot.overlap === 'skip'
      ? JSON.stringify([o.tenantId ?? null, o.key ?? null])
      : undefined;
    const settle = async (): Promise<ScheduleOutcome> => {
      if (source.kind === 'produce' && source.late) return skip('missed');
      if (guard !== undefined) {
        if (job.active.has(guard)) return skip('overlap');
        job.active.add(guard);
      }
      const controller = new AbortController();
      const forward = (): void => { controller.abort(outer?.reason); };
      outer?.addEventListener('abort', forward, { once: true });
      const { promise: done, resolve: finish } = Promise.withResolvers<undefined>();
      const flight: Flight = { controller, done, lingering: undefined };
      const release = (): void => {
        outer?.removeEventListener('abort', forward);
        flights.delete(flight);
        if (guard !== undefined) job.active.delete(guard);
        finish(undefined);
      };
      flights.add(flight);
      const body = async (): Promise<ScheduleOutcome> => {
        if (source.kind === 'produce') {
          if (claim !== undefined) {
            let won: unknown;
            try {
              won = await claim(o, claimTtl(source.engine, o.scheduledAt), controller.signal);
            } catch (cause) {
              throw new ScheduleError('SCHEDULE_CLAIM_FAILED', `claim() failed for job ${echo(o.job)}`, { cause });
            }
            if (won === false) return skip('claimed');
            if (won !== true) throw new ScheduleError('SCHEDULE_CLAIM_FAILED', `claim() returned ${echo(won)} for job ${echo(o.job)}`);
            throwIfAborted(controller.signal);
          }
          if (source.dispatch !== undefined) {
            await source.dispatch(o, controller.signal);
            return { status: 'dispatched', id: o.id };
          }
        }
        return execute(job, o, flight);
      };
      try {
        return await body();
      } finally {
        if (flight.lingering === undefined) release();
        else void flight.lingering.then(release, release);
      }
    };
    try {
      const outcome = await settle();
      if (onEvent !== undefined) {
        emit({ type: outcome.status, job: o.job, id: o.id, ...(outcome.status === 'skipped' ? { reason: outcome.reason } : {}) });
      }
      return outcome;
    } catch (error) {
      if (onEvent !== undefined) emit({ type: 'failed', job: o.job, id: o.id, ...codeOf(error), error });
      throw error;
    }
  };

  const produce = (job: Job, engine: Engine, slot: Slot, now: number, via: DispatchFn | undefined, signal: AbortSignal | undefined) =>
    pipeline(
      job,
      createOccurrence({ job: job.snapshot.job, scheduledAt: slot.at, slot: slot.slot, tz: engine.tz }),
      { kind: 'produce', engine, dispatch: via, late: job.snapshot.missed === 'skip' && now - slot.at >= tolerance },
      signal
    );

  const scheduled = (job: Job): Engine | undefined => (job.snapshot.scope === 'global' ? job.engine : undefined);

  const plan = (job: Job, engine: Engine): void => {
    job.due = engine.find(job.mark, 1)?.at ?? Infinity;
  };

  const disarm = (): void => {
    if (timer === undefined) return;
    clock.clearTimer(timer);
    timer = undefined;
  };

  const arm = (): void => {
    disarm();
    let earliest = Infinity;
    for (const job of jobs.values()) if (job.due < earliest) earliest = job.due;
    if (earliest === Infinity) return;
    timer = clock.setTimer(wake, Math.min(MAX_SLEEP_MS, Math.max(0, earliest - clock.now())));
  };

  const wake = (): void => {
    timer = undefined;
    const now = clock.now();
    const ready: [Job, Engine, Slot][] = [];
    for (const job of jobs.values()) {
      const engine = scheduled(job);
      if (engine === undefined || job.due > now) continue;
      const slot = engine.find(now, -1);
      job.mark = now;
      plan(job, engine);
      if (slot !== undefined) ready.push([job, engine, slot]);
    }
    arm();
    for (const [job, engine, slot] of ready) {
      if (phase !== 'running') return;
      produce(job, engine, slot, now, dispatch, undefined).catch((error: unknown) => {
        if (onEvent === undefined) logUnobserved(`job ${echo(job.snapshot.job)} failed`, error);
      });
    }
  };

  const start = (): void => {
    if (phase === 'destroyed' || draining !== undefined) {
      throw new ScheduleError('SCHEDULE_STOPPED', 'Scheduler cannot start while draining or after destroy()');
    }
    if (phase === 'running') return;
    phase = 'running';
    const now = clock.now();
    for (const job of jobs.values()) {
      const engine = scheduled(job);
      if (engine === undefined) continue;
      job.mark = Math.max(job.mark, now);
      plan(job, engine);
    }
    arm();
  };

  const abortAll = (): void => {
    const reason = new ScheduleError('SCHEDULE_ABORTED', 'Scheduler is shutting down');
    for (const flight of flights) flight.controller.abort(reason);
  };

  const beginDrain = (): Drain => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    let timers: unknown[] = [];
    let budget = 0;
    const clear = (): void => {
      for (const t of timers) clock.clearTimer(t);
      timers = [];
    };
    const finish = (): void => {
      resolve(undefined);
    };
    const limit = (ms: number): void => {
      clear();
      budget = ms;
      state.deadline = clock.now() + ms;
      if (ms <= 0) {
        abortAll();
        finish();
      } else timers = [clock.setTimer(abortAll, ms * 0.75), clock.setTimer(finish, ms)];
    };
    const done = promise.then(() => {
      clear();
      draining = undefined;
      if (flights.size === 0) return;
      const error = new ScheduleError('SCHEDULE_DRAIN_TIMEOUT', `${String(flights.size)} scheduled run(s) still active after ${String(budget)}ms`);
      if (onEvent === undefined) logUnobserved(error.message, error);
      else emit({ type: 'drain-timeout', code: error.code, error });
    });
    const state: Drain = { done, limit, deadline: Infinity };
    void Promise.all([...flights].map((f) => f.done)).then(finish);
    return state;
  };

  const halt = (budget: number): Promise<void> => {
    disarm();
    if (draining === undefined) {
      if (flights.size === 0) return Promise.resolve();
      draining = beginDrain();
    }
    const current = draining;
    if (clock.now() + budget < current.deadline) current.limit(budget);
    return current.done;
  };

  const checkTenant = (job: Job, tenantId: string | undefined, reject: (why: string) => ScheduleError): void => {
    if (job.snapshot.scope === 'tenant' && tenantId === undefined) {
      throw new ScheduleError('SCHEDULE_TENANT_REQUIRED', `Job ${echo(job.snapshot.job)} requires a tenantId`);
    }
    if (job.snapshot.scope === 'global' && tenantId !== undefined) {
      throw reject(`global job ${echo(job.snapshot.job)} does not accept a tenantId`);
    }
  };

  const inspect = (): ScheduleSnapshot => snapshotOf(base, jobs.values());

  const scheduler: Scheduler = {
    name: 'schedule',
    ...(needs === undefined ? {} : { needs }),

    cron(name: string, when: When, handler: ScheduleHandler, jobOptions?: JobOptions): Scheduler {
      if (!isIdentifier(name)) throw invalidOption('job', name, ID_FIX);
      if (jobs.has(name)) throw new ScheduleError('SCHEDULE_DUPLICATE_JOB', `Job ${echo(name)} is already registered`);
      if (typeof handler !== 'function') throw invalidOption('handler', handler, 'Pass handler as a function (run) => unknown.');
      const opts = requireObject('job options', jobOptions);
      const zone = zoneOr(opts.tz, tz).id;
      const overlap = oneOf('overlap', opts.overlap, ['skip', 'allow'] as const, 'skip');
      const missed = oneOf('missed', opts.missed, ['once', 'skip'] as const, 'once');
      const scope = oneOf('scope', opts.scope, ['global', 'tenant'] as const, 'global');
      const timeoutMs = opts.timeoutMs === undefined ? undefined : duration('timeoutMs', opts.timeoutMs, 1, MAX_TIMER_MS);
      if (scope === 'tenant' && tenants === undefined) {
        throw new ScheduleError('SCHEDULE_TENANT_REQUIRED', `Job ${echo(name)} needs a tenants binding`, {
          fix: 'Pass tenants: { resolve } to createSchedule().',
        });
      }
      const engine = when === 'external' ? undefined : buildEngine(when, { tz: zone, dayMatch: opts.dayMatch });
      const snapshot: ScheduleJobSnapshot = Object.freeze({
        job: name,
        when: engine?.everyMs === undefined ? (when as string).trim() : Object.freeze({ everyMs: engine.everyMs }),
        kind: engine?.kind ?? 'external',
        tz: zone,
        overlap,
        missed,
        scope,
      });
      const job: Job = { snapshot, engine, handler, timeoutMs, active: new Set(), mark: -Infinity, due: Infinity };
      jobs.set(name, job);
      if (phase === 'running' && engine !== undefined && scope === 'global') {
        job.mark = clock.now();
        plan(job, engine);
        arm();
      }
      return scheduler;
    },

    start,

    async stop() {
      if (phase !== 'destroyed') phase = 'stopped';
      await halt(drainTimeoutMs);
    },

    async tick(raw?: TickInput) {
      admit();
      const { at, since, dispatch: override, signal } = requireObject('tick input', raw);
      const via = optionalFn('dispatch', override) ?? dispatch;
      throwIfAborted(readSignal(signal));
      const end = at === undefined ? Math.floor(clock.now() / heartbeat) * heartbeat : toInstant(at);
      const begin = since === undefined ? end - heartbeat : toInstant(since);
      if (begin > end) throw new ScheduleError('SCHEDULE_INVALID_INSTANT', 'since must not be after at', { fix: 'Pass a since value at or before at.' });
      const names: string[] = [];
      const runs: Promise<ScheduleOutcome>[] = [];
      for (const job of jobs.values()) {
        const engine = scheduled(job);
        const slot = engine?.find(end, -1);
        if (engine === undefined || slot === undefined || slot.at <= begin) continue;
        names.push(job.snapshot.job);
        runs.push(produce(job, engine, slot, end, via, signal));
      }
      const outcomes: ScheduleOutcome[] = [];
      const failed: string[] = [];
      const errors: unknown[] = [];
      (await Promise.allSettled(runs)).forEach((r, i) => {
        if (r.status === 'fulfilled') outcomes.push(r.value);
        else {
          failed.push(names[i] ?? '');
          errors.push(r.reason);
        }
      });
      if (failed.length > 0) {
        const message = `${String(failed.length)} of ${String(runs.length)} scheduled jobs failed`;
        throw new ScheduleError('SCHEDULE_TICK_FAILED', message, { cause: new AggregateError(errors, message), details: { failed, outcomes } });
      }
      return outcomes;
    },

    async trigger(name: string, raw?: TriggerInput) {
      admit();
      const job = lookup(name);
      const opts = requireObject('trigger input', raw);
      const signal = readSignal(opts.signal);
      throwIfAborted(signal);
      const via = optionalFn('dispatch', opts.dispatch) ?? dispatch;
      const at = opts.at === undefined ? toInstant(clock.now()) : toInstant(opts.at);
      const tenantId = optionalId('tenantId', opts.tenantId);
      const key = optionalId('key', opts.key);
      checkTenant(job, tenantId, (why) => new ScheduleError('SCHEDULE_INVALID_OPTIONS', why, { fix: "Remove tenantId or register the job with { scope: 'tenant' }." }));
      const zone = opts.tz === undefined ? job.snapshot.tz : getZone(opts.tz).id;
      const engine = job.engine === undefined || zone === job.engine.tz
        ? job.engine
        : buildEngine(job.snapshot.when, { tz: zone, dayMatch: job.engine.fields?.dayMatch });
      const slot = engine === undefined ? epochSlot(at) : engine.previous(at);
      const o = createOccurrence({ job: name, scheduledAt: slot.at, slot: slot.slot, tz: zone, tenantId, key });
      return pipeline(job, o, { kind: 'produce', engine, dispatch: via, late: false }, signal);
    },

    async execute(message: unknown, raw?: ExecuteInput) {
      admit();
      const signal = readSignal(requireObject('execute input', raw).signal);
      throwIfAborted(signal);
      const o = validateOccurrenceMessage(message);
      const job = lookup(o.job);
      checkTenant(job, o.tenantId, invalidMessage);
      return pipeline(job, o, CONSUME, signal);
    },

    inspect,

    explain: (name: string, opts?: ExplainOptions) => explainJob(lookup(name), requireObject('explain options', opts), () => clock.now()),

    setup(ctx: ExtensionContext) {
      if (host !== undefined) {
        contested = true;
        throw new ScheduleError('SCHEDULE_ALREADY_BOUND', 'Scheduler is already bound to an application');
      }
      ctx.decorate('schedule', scheduler);
      host = ctx.app;
      if (phase === 'destroyed') {
        phase = 'idle';
        flights.clear();
      }
    },

    onServe() {
      if (mode === 'auto' && phase === 'idle') start();
    },

    async destroy(ctx?: TeardownContext) {
      // Teardown contexts carry no app identity, so a rejected second app must not tear down the live one.
      if (contested && host?.isReady === true && host.isDraining === false) return;
      contested = false;
      phase = 'destroyed';
      const remaining = ctx?.remainingMs() ?? Infinity;
      await halt(Math.max(0, Math.min(drainTimeoutMs, remaining - DRAIN_MARGIN_MS)));
      host = undefined;
    },

    [INSPECT_PROVIDER]: inspect,
    [DOCTOR_PROVIDER]: () => diagnose(base, jobs.values(), clock.now()),
  };
  return scheduler;
}

export function createSchedule<T extends ScheduleTenant = ScheduleTenant>(options?: ScheduleOptions<T>): Scheduler {
  return buildScheduler(options as ScheduleOptions | undefined, systemClock);
}
