import { describe, expect, it } from 'vitest';
import { createSchedule, type Occurrence, type ScheduleRun } from '../index.js';
import { createOccurrence } from '../occurrence.js';
import { createTestSchedule } from '../testing.js';
import { DAY, deferred, HOUR, MIN, ms, noop, oracleId, rejection, thrown } from './helpers.js';

const T0 = ms('2026-01-01T00:00:00Z');

describe('registration', () => {
  it('rejects duplicate, malformed, and invalid jobs and options', () => {
    const s = createSchedule();
    expect(s.cron('a', '* * * * *', noop)).toBe(s);
    expect(thrown(() => s.cron('a', '* * * * *', noop)).code).toBe('SCHEDULE_DUPLICATE_JOB');
    expect(thrown(() => s.cron('', '* * * * *', noop)).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect(thrown(() => s.cron('b', '* * * * *', 1 as never)).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect(thrown(() => s.cron('b', '* * * * *', noop, { overlap: 'queue' as never })).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect(thrown(() => s.cron('b', '* * * * *', noop, { timeoutMs: 0 })).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect(thrown(() => s.cron('b', 'external', noop, { tz: 'EST' })).code).toBe('SCHEDULE_INVALID_TZ');
    expect(thrown(() => s.cron('b', 'external', noop, { scope: 'tenant' })).code).toBe('SCHEDULE_TENANT_REQUIRED');
    for (const bad of [{ trigger: 'now' }, { claim: 1 }, { dispatch: 1 }, { onEvent: 1 }, { tenants: {} }, { drainTimeoutMs: -1 }, { needs: 'db' }]) {
      expect(thrown(() => createSchedule(bad as never)).code).toBe('SCHEDULE_INVALID_OPTIONS');
    }
    expect(thrown(() => createSchedule({ trigger: { everyMs: 10 } })).code).toBe('SCHEDULE_INVALID_CRON');
  });

  it('rejects unknown jobs, including prototype names', async () => {
    const s = createSchedule();
    expect((await rejection(s.trigger('toString'))).code).toBe('SCHEDULE_UNKNOWN_JOB');
    const o = createOccurrence({ job: 'ghost', scheduledAt: T0, slot: `@${T0}`, tz: 'UTC' });
    expect((await rejection(s.execute(o))).code).toBe('SCHEDULE_UNKNOWN_JOB');
  });
});

describe('tick', () => {
  it('evaluates (since, at] and coalesces to the latest slot per job', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    const seen: number[] = [];
    schedule.cron('m', '* * * * *', (r) => void seen.push(r.scheduledAt));
    schedule.cron('ext', 'external', noop);
    expect(await schedule.tick({ since: T0, at: T0 + MIN - 1 })).toEqual([]);
    expect(await schedule.tick({ since: T0, at: T0 + 5 * MIN })).toEqual([
      { status: 'completed', id: await oracleId('m', null, null, `@${T0 + 5 * MIN}`) },
    ]);
    expect(seen).toEqual([T0 + 5 * MIN]);
    expect((await rejection(schedule.tick({ since: T0 + 1, at: T0 }))).code).toBe('SCHEDULE_INVALID_INSTANT');
  });

  it('defaults the window to one heartbeat and floors an implicit end', async () => {
    const { schedule } = createTestSchedule({ now: T0 + 7 * MIN, trigger: { everyMs: 5 * MIN } });
    const seen: number[] = [];
    schedule.cron('m', '3 * * * *', (r) => void seen.push(r.scheduledAt));
    await schedule.tick();
    await schedule.tick({ at: T0 + 8 * MIN - 1 });
    await schedule.tick({ at: T0 + 8 * MIN });
    expect(seen).toEqual([T0 + 3 * MIN, T0 + 3 * MIN]);
  });

  it('settles every job before throwing SCHEDULE_TICK_FAILED', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    const boom = new Error('boom');
    let done = false;
    schedule.cron('bad', '* * * * *', () => { throw boom; });
    schedule.cron('good', '* * * * *', async () => { await new Promise((r) => setTimeout(r, 5)); done = true; });
    const err = await rejection(schedule.tick({ at: T0 }));
    expect(done).toBe(true);
    expect(err.code).toBe('SCHEDULE_TICK_FAILED');
    expect((err.cause as AggregateError).errors).toEqual([boom]);
    expect(err.details).toMatchObject({ failed: ['bad'] });
  });

  it('drops late occurrences only under missed: skip', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    schedule.cron('once', '0 * * * *', noop);
    schedule.cron('skip', '0 * * * *', noop, { missed: 'skip' });
    const out = await schedule.tick({ since: T0 - 1, at: T0 + 10 * MIN });
    expect(out.map((o) => (o.status === 'skipped' ? o.reason : o.status))).toEqual(['completed', 'missed']);
    expect((await schedule.tick({ at: T0 }))[1]?.status).toBe('completed');
  });

  it('refuses work when the caller signal is already aborted', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    schedule.cron('m', '* * * * *', noop);
    const signal = AbortSignal.abort();
    expect((await rejection(schedule.tick({ at: T0, signal }))).code).toBe('SCHEDULE_ABORTED');
    expect((await rejection(schedule.trigger('m', { signal }))).code).toBe('SCHEDULE_ABORTED');
  });
});

describe('trigger', () => {
  it('snaps cron jobs back and keeps exact times for external jobs', async () => {
    const { schedule } = createTestSchedule({ now: T0 + 90_000 });
    const runs: ScheduleRun[] = [];
    schedule.cron('c', '0 0-23 * * *', (r) => void runs.push(r));
    schedule.cron('e', 'external', (r) => void runs.push(r));
    const a = await schedule.trigger('c');
    const b = await schedule.trigger('c', { at: T0 + 30 * MIN });
    expect(a.id).toBe(b.id);
    await schedule.trigger('e', { at: T0 + 1234, key: 'k', tz: 'Asia/Dhaka' });
    await schedule.trigger('c', { at: '2026-01-01T00:10:00Z', tz: 'Asia/Kathmandu' });
    expect(runs.map((r) => [r.scheduledAt, r.slot, r.tz, r.key])).toEqual([
      [T0, '2026-01-01T00:00', 'UTC', undefined],
      [T0, '2026-01-01T00:00', 'UTC', undefined],
      [T0 + 1234, `@${T0 + 1234}`, 'Asia/Dhaka', 'k'],
      [T0 - 45 * MIN, '2026-01-01T05:00', 'Asia/Kathmandu', undefined],
    ]);
    expect((await rejection(schedule.trigger('e', { key: '' }))).code).toBe('SCHEDULE_INVALID_OPTIONS');
  });

  it('forwards caller aborts to the handler', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    const ctrl = new AbortController();
    let aborted = false;
    schedule.cron('e', 'external', (r) => new Promise<void>((res) => r.signal.addEventListener('abort', () => { aborted = true; res(); })));
    const p = schedule.trigger('e', { signal: ctrl.signal });
    await Promise.resolve();
    ctrl.abort();
    await p;
    expect(aborted).toBe(true);
  });
});

describe('overlap and timeout', () => {
  it('skips overlapping runs by default and permits them with allow', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    const gate = deferred();
    schedule.cron('s', '* * * * *', () => gate.promise);
    schedule.cron('a', '* * * * *', () => gate.promise, { overlap: 'allow' });
    const first = schedule.trigger('s');
    expect(await schedule.trigger('s')).toMatchObject({ status: 'skipped', reason: 'overlap' });
    const other = schedule.trigger('s', { key: 'other' });
    const both = [schedule.trigger('a'), schedule.trigger('a')];
    gate.resolve();
    expect((await Promise.all([first, other, ...both])).map((o) => o.status)).toEqual(['completed', 'completed', 'completed', 'completed']);
    expect((await schedule.trigger('s')).status).toBe('completed');
  });

  it('releases the guard after a failure', async () => {
    const { schedule } = createTestSchedule({ now: T0 });
    const boom = new Error('x');
    schedule.cron('s', 'external', () => { throw boom; });
    expect(await rejection(schedule.trigger('s'))).toBe(boom);
    expect(await rejection(schedule.trigger('s'))).toBe(boom);
  });

  it('aborts on timeout and holds the guard until the handler settles', async () => {
    const { schedule, clock } = createTestSchedule({ now: T0 });
    const gate = deferred();
    let signal: AbortSignal | undefined;
    schedule.cron('s', 'external', (r) => { signal = r.signal; return gate.promise; }, { timeoutMs: 1000 });
    const p = rejection(schedule.trigger('s'));
    await clock.advance(1000);
    expect((await p).code).toBe('SCHEDULE_TIMEOUT');
    expect(signal?.aborted).toBe(true);
    expect(await schedule.trigger('s')).toMatchObject({ reason: 'overlap' });
    gate.resolve();
    await clock.advance(0);
    expect((await schedule.trigger('s')).status).toBe('completed');
    expect(clock.pending()).toBe(0);
  });
});

describe('claim', () => {
  it('runs once across replicas and sizes the TTL', async () => {
    const store = new Map<string, number>();
    const claim = (o: Occurrence, ttl: number) => {
      if (store.has(o.id)) return false;
      store.set(o.id, ttl);
      return true;
    };
    const a = createTestSchedule({ now: T0, claim }).schedule;
    const b = createTestSchedule({ now: T0, claim }).schedule;
    for (const s of [a, b]) s.cron('d', '@daily', noop).cron('y', '@yearly', noop).cron('e', 'external', noop);
    expect((await a.trigger('d')).status).toBe('completed');
    expect(await b.trigger('d')).toMatchObject({ status: 'skipped', reason: 'claimed' });
    await a.trigger('y');
    await a.trigger('e');
    expect([...store.values()]).toEqual([DAY + HOUR, 35 * DAY, 35 * DAY]);
  });

  it('fails closed on errors and non-boolean results', async () => {
    let ran = 0;
    for (const claim of [() => { throw new Error('down'); }, () => Promise.reject(new Error('down')), () => 'OK' as never]) {
      const { schedule } = createTestSchedule({ now: T0, claim });
      schedule.cron('e', 'external', () => ran++);
      expect((await rejection(schedule.trigger('e'))).code).toBe('SCHEDULE_CLAIM_FAILED');
      expect((await rejection(schedule.trigger('e'))).code).toBe('SCHEDULE_CLAIM_FAILED');
    }
    expect(ran).toBe(0);
  });
});

describe('dispatch and execute', () => {
  it('round-trips through a BullMQ-style queue that deduplicates by jobId', async () => {
    const jobs = new Map<string, { data: unknown }>();
    const ran: string[] = [];
    const make = () =>
      createSchedule({
        dispatch: (o) => {
          if (o.id.includes(':') || String(parseInt(o.id, 10)) === o.id) throw new Error('invalid jobId');
          if (!jobs.has(o.id)) jobs.set(o.id, { data: structuredClone(o) });
        },
      }).cron('billing:rollup', '*/5 * * * *', (r) => void ran.push(r.id));
    const [a, b] = [make(), make()];
    const [out] = await a.tick({ at: T0 });
    await b.tick({ at: T0 });
    expect(out?.status).toBe('dispatched');
    expect(ran).toEqual([]);
    expect(jobs.size).toBe(1);
    for (const job of jobs.values()) expect(await b.execute(job.data)).toEqual({ status: 'completed', id: out?.id });
    expect(ran).toEqual([out?.id]);
  });

  it('round-trips through SQS-style JSON bodies and reports failures per message', async () => {
    const queue: { messageId: string; body: string }[] = [];
    const schedule = createSchedule({ trigger: { everyMs: MIN }, dispatch: (o) => void queue.push({ messageId: o.id, body: JSON.stringify(o) }) });
    const boom = new Error('retry me');
    schedule.cron('ok', '* * * * *', noop).cron('bad', '* * * * *', () => { throw boom; });
    await schedule.tick({ at: T0 });
    queue.push({ messageId: 'forged', body: queue[0]!.body.replace('"job":"ok"', '"job":"bad"') });
    const results = await Promise.allSettled(queue.map((m) => schedule.execute(JSON.parse(m.body))));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toBe(boom);
    expect((results[2] as PromiseRejectedResult).reason).toMatchObject({ code: 'SCHEDULE_INVALID_MESSAGE' });
  });

  it('uses a per-call dispatch for invocation-scoped bindings', async () => {
    const schedule = createSchedule({ trigger: { everyMs: MIN } });
    const ran: string[] = [];
    schedule.cron('digest', '0 9 * * MON-FRI', (r) => void ran.push(r.slot), { tz: 'Europe/Berlin' });
    const batch: unknown[] = [];
    const env = { JOBS: { send: async (o: unknown) => void batch.push(structuredClone(o)) } };
    await schedule.tick({ at: ms('2026-01-05T08:00:00Z'), dispatch: (o) => env.JOBS.send(o) });
    await schedule.trigger('digest', { at: ms('2026-01-06T08:00:00Z'), dispatch: (o) => env.JOBS.send(o) });
    expect(ran).toEqual([]);
    await Promise.all(batch.map((m) => schedule.execute(m)));
    expect(ran).toEqual(['2026-01-05T09:00', '2026-01-06T09:00']);
  });

  it('execute bypasses claim, dispatch, and overlap and trusts queued slots', async () => {
    const gate = deferred();
    let calls = 0;
    const schedule = createSchedule({ claim: () => { calls++; return false; }, dispatch: () => calls++ });
    schedule.cron('j', '0 0 1 1 *', () => gate.promise);
    const o = createOccurrence({ job: 'j', scheduledAt: T0, slot: `@${T0}`, tz: 'UTC' });
    const both = Promise.all([schedule.execute(o), schedule.execute(o)]);
    gate.resolve();
    expect((await both).map((r) => r.status)).toEqual(['completed', 'completed']);
    expect(calls).toBe(0);
  });

  it('propagates dispatch failures without running inline', async () => {
    const boom = new Error('broker down');
    let ran = false;
    const schedule = createSchedule({ dispatch: () => Promise.reject(boom) });
    schedule.cron('j', 'external', () => { ran = true; });
    expect(await rejection(schedule.trigger('j', { at: T0 }))).toBe(boom);
    expect(ran).toBe(false);
  });
});
