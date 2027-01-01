import { createApp } from '@nextrush/core';
import { OBSERVE_HANDLE_KEY } from '@nextrush/stage-meta';
import type { TeardownContext } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createSchedule, type ScheduleEvent } from '../index.js';
import { createOccurrence } from '../occurrence.js';
import { buildScheduler } from '../scheduler.js';
import { createManualClock, createTestSchedule } from '../testing.js';
import { DAY, deferred, HOUR, MIN, ms, noop, rejection, thrown } from './helpers.js';

const T0 = ms('2026-01-01T00:00:00Z');
const teardown = (remaining = Infinity): TeardownContext => ({
  signal: new AbortController().signal,
  deadlineMs: Infinity,
  remainingMs: () => remaining,
});

describe('timer', () => {
  it('fires due jobs from a single timer and stops cleanly', async () => {
    const { schedule, clock } = createTestSchedule({ now: T0 });
    const seen: string[] = [];
    schedule.cron('a', '* * * * *', (r) => void seen.push(`a${(r.scheduledAt - T0) / MIN}`));
    schedule.cron('b', '*/2 * * * *', (r) => void seen.push(`b${(r.scheduledAt - T0) / MIN}`));
    expect(clock.pending()).toBe(0);
    schedule.start();
    schedule.start();
    expect(clock.pending()).toBe(1);
    await clock.advance(2 * MIN);
    expect(seen).toEqual(['a1', 'a2', 'b2']);
    schedule.cron('c', { everyMs: 1000 }, () => void seen.push('c'));
    await clock.advance(1000);
    expect(seen.at(-1)).toBe('c');
    await schedule.stop();
    expect(clock.pending()).toBe(0);
  });

  it('caps every sleep at one minute across 400 days', async () => {
    let now = ms('2026-01-01T00:00:01Z');
    let wake: (() => void) | undefined;
    let delay = 0;
    let maxDelay = 0;
    let armed = 0;
    const schedule = buildScheduler({}, {
      now: () => now,
      setTimer: (fn, d) => { wake = fn; delay = d; maxDelay = Math.max(maxDelay, d); armed++; return 1; },
      clearTimer: () => { wake = undefined; },
    });
    const seen: number[] = [];
    schedule.cron('yearly', '@yearly', (r) => void seen.push(r.scheduledAt));
    schedule.start();
    const end = now + 400 * DAY;
    while (now + delay <= end) {
      now += delay;
      const fn = wake!;
      wake = undefined;
      fn();
    }
    await schedule.stop();
    expect(maxDelay).toBe(MIN);
    expect(armed).toBeGreaterThan(400 * 1440 - 2);
    expect(seen).toEqual([ms('2027-01-01T00:00:00Z')]);
  });

  it('fires on the system clock', async () => {
    const fired = deferred<number>();
    const schedule = createSchedule().cron('a', { everyMs: 1000 }, (r) => fired.resolve(r.scheduledAt));
    schedule.start();
    expect((await fired.promise) % 1000).toBe(0);
    await schedule.stop();
  });

  it('does not refire after a backward clock step', async () => {
    const { schedule, clock } = createTestSchedule({ now: T0 });
    const seen: number[] = [];
    schedule.cron('a', '* * * * *', (r) => void seen.push(r.scheduledAt - T0));
    schedule.start();
    await clock.advance(MIN);
    clock.jump(-30_000);
    await clock.advance(MIN);
    expect(seen).toEqual([MIN]);
    await clock.advance(30_000);
    expect(seen).toEqual([MIN, 2 * MIN]);
  });

  it('coalesces after a forward jump and honours missed: skip', async () => {
    const { schedule, clock, events } = createTestSchedule({ now: T0 });
    const seen: number[] = [];
    schedule.cron('once', '*/10 * * * *', (r) => void seen.push(r.scheduledAt - T0));
    schedule.cron('skip', '*/10 * * * *', noop, { missed: 'skip' });
    schedule.start();
    clock.jump(HOUR + 5 * MIN);
    await clock.advance(MIN);
    expect(seen).toEqual([HOUR]);
    expect(events.find((e) => e.job === 'skip')).toMatchObject({ type: 'skipped', reason: 'missed' });
  });

  it('reports timer failures and keeps running', async () => {
    const { schedule, clock, events } = createTestSchedule({ now: T0, onEvent: () => { throw new Error('listener'); } });
    const spy = vi.spyOn(console, 'error').mockImplementation(noop);
    let n = 0;
    schedule.cron('a', '* * * * *', () => { n++; throw new Error('boom'); });
    schedule.start();
    await clock.advance(2 * MIN);
    spy.mockRestore();
    expect(n).toBe(2);
    expect(events.map((e) => e.type)).toEqual(['failed', 'failed']);
  });

  it('logs unobserved timer failures', async () => {
    const clock = createManualClock(T0);
    const schedule = buildScheduler({}, clock);
    const spy = vi.spyOn(console, 'error').mockImplementation(noop);
    const boom = new Error('boom');
    schedule.cron('a', '* * * * *', () => { throw boom; });
    schedule.start();
    await clock.advance(MIN);
    expect(spy.mock.calls[0]).toContain(boom);
    spy.mockRestore();
  });

  it('produces the same occurrence from timer, tick, and trigger', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 400 * DAY }), fc.constantFrom('*/7 * * * *', '30 2 * * *', '0 9 * * MON'), async (offset, when) => {
        const { schedule, clock, events } = createTestSchedule({ now: T0 + offset, tz: 'America/New_York' });
        schedule.cron('j', when, noop);
        const next = schedule.explain('j', { count: 1 }).entries[0]!;
        schedule.start();
        clock.jump(next.at - clock.now());
        await clock.advance(MIN);
        const fired = events[0]?.id;
        await schedule.stop();
        const other = createSchedule({ tz: 'America/New_York' }).cron('j', when, noop);
        expect(fired).toBe(next.id);
        expect((await other.tick({ at: next.at }))[0]?.id).toBe(next.id);
        expect((await other.trigger('j', { at: next.at })).id).toBe(next.id);
      }),
      { seed: 7, numRuns: 20 }
    );
  });
});

describe('application lifecycle', () => {
  it('binds without starting, starts on serve, and drains on close', async () => {
    const { schedule, clock } = createTestSchedule({ now: T0 });
    schedule.cron('a', '* * * * *', noop);
    const app = createApp().extend(schedule);
    await app.ready();
    expect(app.schedule).toBe(schedule);
    expect(clock.pending()).toBe(0);
    schedule.onServe();
    expect(clock.pending()).toBe(1);
    expect(await app.close({ timeout: 2000 })).toEqual([]);
    expect(clock.pending()).toBe(0);
    expect((await rejection(schedule.trigger('a'))).code).toBe('SCHEDULE_STOPPED');
    expect(thrown(() => schedule.start()).code).toBe('SCHEDULE_STOPPED');
    schedule.onServe();
    expect(clock.pending()).toBe(0);
  });

  it('ignores onServe outside auto mode', () => {
    for (const trigger of ['manual', { everyMs: MIN }] as const) {
      const { schedule, clock } = createTestSchedule({ now: T0, trigger });
      schedule.cron('a', '* * * * *', noop);
      schedule.onServe();
      expect(clock.pending()).toBe(0);
    }
  });

  it('rejects a second app and leaves the first binding intact', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    schedule.cron('a', 'external', noop);
    const first = createApp().extend(schedule);
    await first.ready();
    const second = createApp().extend(schedule);
    expect((await rejection(second.ready())).code).toBe('SCHEDULE_ALREADY_BOUND');
    await second.close();
    expect((await schedule.trigger('a')).status).toBe('completed');
    await first.close();
  });

  it('binds again after a rolled-back boot', async () => {
    const { schedule, clock } = createTestSchedule({ now: T0 });
    schedule.cron('a', '* * * * *', noop);
    let fail = true;
    const app = createApp().extend(schedule);
    app.extend({ name: 'flaky', setup: () => { if (fail) throw new Error('boot'); } });
    await rejection(app.ready());
    expect((await rejection(schedule.trigger('a'))).code).toBe('SCHEDULE_STOPPED');
    fail = false;
    await app.ready();
    expect(app.schedule).toBe(schedule);
    schedule.onServe();
    expect(clock.pending()).toBe(1);
    await app.close();
  });

  it('forwards needs and tolerates destroy before setup', async () => {
    const s = createSchedule({ needs: ['db'] });
    expect(s.needs).toEqual(['db']);
    await s.destroy(teardown());
    await s.destroy(teardown());
  });

  it('reopens admission when restarted after stop', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    schedule.cron('a', 'external', noop);
    await schedule.stop();
    expect((await rejection(schedule.tick())).code).toBe('SCHEDULE_STOPPED');
    schedule.start();
    expect((await schedule.trigger('a')).status).toBe('completed');
  });
});

describe('drain', () => {
  const hung = (drainTimeoutMs?: number) => {
    const t = createTestSchedule({ now: T0, ...(drainTimeoutMs === undefined ? {} : { drainTimeoutMs }) });
    const gate = deferred();
    const ref: { signal?: AbortSignal } = {};
    t.schedule.cron('a', 'external', (r) => { ref.signal = r.signal; return gate.promise; });
    const run = t.schedule.trigger('a');
    return { ...t, gate, ref, run };
  };

  it('waits for in-flight work without aborting it', async () => {
    const h = hung();
    let closed = false;
    const closing = h.schedule.destroy(teardown()).then(() => { closed = true; });
    await h.clock.advance(1000);
    expect(closed).toBe(false);
    h.gate.resolve();
    await closing;
    expect(h.ref.signal?.aborted).toBe(false);
    expect(h.clock.pending()).toBe(0);
  });

  it('aborts at 75% and gives up 500ms before the core deadline', async () => {
    const h = hung();
    let closed = false;
    const closing = h.schedule.destroy(teardown(2500)).then(() => { closed = true; });
    await h.clock.advance(1499);
    expect(h.ref.signal?.aborted).toBe(false);
    await h.clock.advance(1);
    expect(h.ref.signal?.aborted).toBe(true);
    await h.clock.advance(499);
    expect(closed).toBe(false);
    await h.clock.advance(1);
    await closing;
    expect(h.events).toEqual([expect.objectContaining({ type: 'drain-timeout', code: 'SCHEDULE_DRAIN_TIMEOUT' })]);
    expect(h.clock.pending()).toBe(0);
  });

  it('uses drainTimeoutMs when core is unbounded and zero when the deadline is near', async () => {
    const h = hung(400);
    const closing = h.schedule.destroy(teardown());
    await h.clock.advance(400);
    await closing;
    expect(h.events[0]?.type).toBe('drain-timeout');
    const z = hung();
    await z.schedule.destroy(teardown(100));
    expect(z.ref.signal?.aborted).toBe(true);
    expect(z.events[0]?.type).toBe('drain-timeout');
  });

  it('shortens an in-progress stop drain to the core deadline', async () => {
    const h = hung();
    const stopping = h.schedule.stop();
    let closed = false;
    const closing = h.schedule.destroy(teardown(1500)).then(() => { closed = true; });
    await h.clock.advance(1000);
    expect(closed).toBe(true);
    await Promise.all([stopping, closing]);
    expect(h.events.filter((e) => e.type === 'drain-timeout')).toHaveLength(1);
    expect(h.clock.pending()).toBe(0);
  });

  it('returns before the real core deadline', async () => {
    const events: ScheduleEvent[] = [];
    const s = createSchedule({ onEvent: (e) => void events.push(e) });
    s.cron('a', 'external', () => new Promise(noop));
    const app = createApp().extend(s);
    await app.ready();
    void s.trigger('a');
    expect(await app.close({ timeout: 600 })).toEqual([]);
    expect(events[0]?.code).toBe('SCHEDULE_DRAIN_TIMEOUT');
  });
});

describe('observe integration', () => {
  const o = createOccurrence({ job: 'a', scheduledAt: T0, slot: `@${T0}`, tz: 'UTC' });

  it('wraps handler calls in runBackground', async () => {
    const spans: string[] = [];
    const s = createSchedule().cron('a', 'external', noop);
    const app = createApp().extend(s);
    await app.ready();
    app.capabilities.set(OBSERVE_HANDLE_KEY, { runBackground: (name: string, fn: () => unknown) => { spans.push(name); return fn(); } });
    await s.execute(o);
    await s.trigger('a', { at: T0 });
    expect(spans).toEqual(['schedule.a', 'schedule.a']);
    await app.close();
  });

  it('runs exactly once and keeps the handler result when tracing misbehaves', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(noop);
    const variants = [
      () => { throw new Error('trace'); },
      () => undefined,
      (_n: string, fn: () => unknown) => { void Promise.resolve(fn()).catch(noop); void Promise.resolve(fn()).catch(noop); },
      (_n: string, fn: () => unknown) => Promise.resolve(fn()).then(() => { throw new Error('trace'); }),
    ];
    for (const runBackground of variants) {
      let ran = 0;
      const boom = new Error('boom');
      const s = createSchedule().cron('a', 'external', () => ran++).cron('b', 'external', () => { throw boom; });
      const app = createApp().extend(s);
      await app.ready();
      app.capabilities.set(OBSERVE_HANDLE_KEY, { runBackground });
      expect((await s.execute(o)).status).toBe('completed');
      expect(await rejection(s.trigger('b', { at: T0 }))).toBe(boom);
      expect(ran).toBe(1);
      await app.close();
    }
    spy.mockRestore();
  });
});

describe('manual clock', () => {
  it('fires timers in order and rejects invalid advances', async () => {
    const clock = createManualClock(T0);
    const seen: number[] = [];
    clock.setTimer(() => void seen.push(clock.now() - T0), 20);
    clock.setTimer(() => { seen.push(clock.now() - T0); clock.setTimer(() => void seen.push(clock.now() - T0), 5); }, 10);
    clock.clearTimer(clock.setTimer(() => void seen.push(-1), 1));
    await clock.advance(30);
    expect(seen).toEqual([10, 15, 20]);
    expect(clock.now()).toBe(T0 + 30);
    expect((await rejection(clock.advance(-1))).code).toBe('SCHEDULE_INVALID_OPTIONS');
  });
});
