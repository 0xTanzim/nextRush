import { DOCTOR_PROVIDER, INSPECT_PROVIDER } from '@nextrush/stage-meta';
import { describe, expect, it, vi } from 'vitest';
import { createSchedule, type Scheduler } from '../index.js';
import { createTestSchedule } from '../testing.js';
import { MIN, ms, noop, oracleId, thrown } from './helpers.js';

const T0 = ms('2026-01-01T00:00:00Z');
const checks = (s: Scheduler) => s[DOCTOR_PROVIDER]().map((c) => `${c.code} ${c.target}`);

describe('inspect', () => {
  it('returns a sorted, clock-free snapshot without tenant data', async () => {
    const s = createSchedule({ tenants: { resolve: (tenantId) => ({ tenantId }) } })
      .cron('z', { everyMs: 5000 }, noop)
      .cron('a', 'external', noop, { scope: 'tenant', tz: 'Asia/Dhaka' })
      .cron('m', '@daily', noop, { overlap: 'allow', missed: 'skip' });
    await s.trigger('a', { at: T0, tenantId: 'secret-tenant' });
    const spy = vi.spyOn(Date, 'now');
    const snap = s.inspect();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(snap).toEqual({
      tz: 'UTC',
      trigger: 'auto',
      seams: { claim: false, dispatch: false, tenants: true },
      jobs: [
        { job: 'a', when: 'external', kind: 'external', tz: 'Asia/Dhaka', overlap: 'skip', missed: 'once', scope: 'tenant' },
        { job: 'm', when: '@daily', kind: 'fixed', tz: 'UTC', overlap: 'allow', missed: 'skip', scope: 'global' },
        { job: 'z', when: { everyMs: 5000 }, kind: 'interval', tz: 'UTC', overlap: 'skip', missed: 'once', scope: 'global' },
      ],
    });
    expect(JSON.stringify(snap)).not.toContain('secret-tenant');
    expect(s[INSPECT_PROVIDER]()).toEqual(snap);
  });
});

describe('explain', () => {
  it('previews local times, DST adjustments, and exact ids', async () => {
    const s = createSchedule({ tz: 'America/New_York' }).cron('j', '30 2 * * *', noop);
    const out = s.explain('j', { from: '2026-03-07T00:00:00Z', count: 2 });
    expect(out).toEqual({
      job: 'j',
      tz: 'America/New_York',
      kind: 'fixed',
      entries: [
        { id: await oracleId('j', null, null, '2026-03-07T02:30'), at: ms('2026-03-07T07:30:00Z'), utc: '2026-03-07T07:30:00.000Z', local: '2026-03-07T02:30:00-05:00', offsetMinutes: -300, slot: '2026-03-07T02:30' },
        { id: await oracleId('j', null, null, '2026-03-08T02:30'), at: ms('2026-03-08T07:00:00Z'), utc: '2026-03-08T07:00:00.000Z', local: '2026-03-08T03:00:00-04:00', offsetMinutes: -240, slot: '2026-03-08T02:30', adjustment: 'gap' },
      ],
    });
  });

  it('caps entries at 100 and validates input', () => {
    const { schedule } = createTestSchedule({ now: T0 });
    schedule.cron('j', '* * * * *', noop).cron('e', 'external', noop);
    expect(schedule.explain('j').entries[0]?.at).toBe(T0 + MIN);
    expect(schedule.explain('j').entries).toHaveLength(5);
    expect(schedule.explain('j', { count: 10_000 }).entries).toHaveLength(100);
    expect(schedule.explain('e')).toEqual({ job: 'e', tz: 'UTC', kind: 'external', entries: [] });
    expect(thrown(() => schedule.explain('j', { count: 0 })).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect(thrown(() => schedule.explain('x')).code).toBe('SCHEDULE_UNKNOWN_JOB');
  });
});

describe('doctor checks', () => {
  it('flags each uncoordinated timer job with its own target', () => {
    const s = createSchedule().cron('a', '@daily', noop).cron('b', '@daily', noop).cron('e', 'external', noop);
    expect(checks(s)).toEqual(['SCHEDULE_UNCOORDINATED_TIMER schedule:a', 'SCHEDULE_UNCOORDINATED_TIMER schedule:b']);
    for (const c of s[DOCTOR_PROVIDER]()) {
      expect(c.fix.length).toBeGreaterThan(10);
      expect(c.retryable).toBe(false);
    }
    expect(checks(createSchedule({ claim: () => true }).cron('a', '@daily', noop))).toEqual([]);
  });

  it('flags claim combined with dispatch', () => {
    expect(checks(createSchedule({ claim: () => true, dispatch: noop }).cron('a', '@daily', noop))).toEqual(['SCHEDULE_CLAIM_WITH_DISPATCH schedule:a']);
  });

  it('flags fixed jobs that hit DST within a year', () => {
    const { schedule } = createTestSchedule({ now: T0, trigger: 'manual', tz: 'America/New_York' });
    schedule.cron('gap', '30 2 * * *', noop).cron('fold', '30 1 1 11 *', noop).cron('safe', '0 9 * * *', noop).cron('int', '*/15 * * * *', noop);
    expect(checks(schedule)).toEqual(['SCHEDULE_DST_ADJUSTED schedule:fold', 'SCHEDULE_DST_ADJUSTED schedule:gap']);
  });

  it('hints at uneven steps and flags coarse heartbeats', () => {
    const { schedule } = createTestSchedule({ now: T0, trigger: { everyMs: 5 * MIN } });
    schedule.cron('a', '*/45 * * * *', noop).cron('b', '0,2 9 * * *', noop).cron('c', '*/5 * * * *', noop);
    expect(checks(schedule)).toEqual([
      'SCHEDULE_UNEVEN_STEP schedule:a',
      'SCHEDULE_HEARTBEAT_TOO_COARSE schedule:b',
    ]);
  });

  it('flags tenant jobs that the timer cannot drive', () => {
    const s = createSchedule({ tenants: { resolve: (tenantId) => ({ tenantId }) } }).cron('t', '@daily', noop, { scope: 'tenant' });
    expect(checks(s)).toEqual(['SCHEDULE_TENANT_JOB_NOT_SCHEDULED schedule:t']);
  });
});
