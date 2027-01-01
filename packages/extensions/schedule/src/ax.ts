import type { DoctorCheck } from '@nextrush/types';
import { hasBit, HOUR, MINUTE, type CronFields } from './cron.js';
import { seekWall, toInstant, type Engine } from './engine.js';
import { duration } from './errors.js';
import { occurrenceId } from './occurrence.js';
import type { ExplainOptions, ScheduleExplanation, ScheduleExplanationEntry, ScheduleJobSnapshot, ScheduleSnapshot } from './types.js';
import { DAY_MS, formatOffset, HOUR_MS, MINUTE_MS, offsetAt, transitionsBetween } from './zone.js';

export interface InspectedJob {
  readonly snapshot: ScheduleJobSnapshot;
  readonly engine: Engine | undefined;
}

const MAX_ENTRIES = 100;
const DEFAULT_ENTRIES = 5;

export function sortedJobs<T extends InspectedJob>(jobs: Iterable<T>): T[] {
  return [...jobs].sort((a, b) => (a.snapshot.job < b.snapshot.job ? -1 : 1));
}

export function snapshotOf(base: Omit<ScheduleSnapshot, 'jobs'>, jobs: Iterable<InspectedJob>): ScheduleSnapshot {
  return { ...base, jobs: sortedJobs(jobs).map((j) => ({ ...j.snapshot })) };
}

function formatLocal(at: number, offset: number): string {
  return new Date(at + offset).toISOString().slice(0, 19) + formatOffset(offset);
}

export function explainJob({ snapshot, engine }: InspectedJob, options: ExplainOptions, now: () => number): ScheduleExplanation {
  const count = options.count === undefined ? DEFAULT_ENTRIES : Math.min(MAX_ENTRIES, duration('count', options.count, 1, Number.MAX_SAFE_INTEGER));
  let cursor = options.from === undefined ? now() : toInstant(options.from);
  const entries: ScheduleExplanationEntry[] = [];
  while (engine !== undefined && entries.length < count) {
    const next = engine.find(cursor, 1);
    if (next === undefined) break;
    const offset = offsetAt(engine.zone, next.at);
    entries.push({
      id: occurrenceId(snapshot.job, undefined, undefined, next.slot),
      at: next.at,
      utc: new Date(next.at).toISOString(),
      local: formatLocal(next.at, offset),
      offsetMinutes: offset / MINUTE_MS,
      slot: next.slot,
      ...(next.adjustment === undefined ? {} : { adjustment: next.adjustment }),
    });
    cursor = next.at;
  }
  return { job: snapshot.job, tz: snapshot.tz, kind: snapshot.kind, entries };
}

function check(code: string, severity: DoctorCheck['severity'], job: string, message: string, fix: string): DoctorCheck {
  const target = `schedule:${job}`;
  return { id: `${code.toLowerCase()}:${target}`, code, severity, target, message, fix, retryable: false, state: 'declared' };
}

function dstHit(engine: Engine, fields: CronFields, now: number): string | undefined {
  for (const tr of transitionsBetween(engine.zone, now, now + 366 * DAY_MS)) {
    const from = tr.at + Math.min(tr.before, tr.after);
    const to = tr.at + Math.max(tr.before, tr.after);
    const wall = seekWall(fields, Math.ceil(from / MINUTE_MS) * MINUTE_MS, to - 1, 1);
    if (wall !== undefined) return new Date(wall).toISOString().slice(0, 16);
  }
  return undefined;
}

function shortestGap(engine: Engine, now: number): number {
  if (engine.everyMs !== undefined) return engine.everyMs;
  const fields = engine.fields;
  if (fields === undefined) return Infinity;
  const times: number[] = [];
  for (let h = 0; h < 24; h++) {
    if (!hasBit(fields.bits, HOUR, h)) continue;
    for (let m = 0; m < 60; m++) if (hasBit(fields.bits, MINUTE, m)) times.push(h * HOUR_MS + m * MINUTE_MS);
  }
  let gap = Infinity;
  const first = times[0] ?? 0;
  let prev = first;
  for (const t of times.slice(1)) {
    gap = Math.min(gap, t - prev);
    prev = t;
  }
  const day = seekWall(fields, Math.floor(now / DAY_MS) * DAY_MS, now + 9 * 366 * DAY_MS, 1);
  if (day !== undefined) {
    const midnight = Math.floor(day / DAY_MS) * DAY_MS;
    const following = seekWall(fields, midnight + DAY_MS, midnight + 2 * DAY_MS - 1, 1);
    if (following !== undefined) gap = Math.min(gap, first + DAY_MS - prev);
  }
  return gap;
}

export function diagnose(base: Omit<ScheduleSnapshot, 'jobs'>, jobs: Iterable<InspectedJob>, now: number): DoctorCheck[] {
  const out: DoctorCheck[] = [];
  const heartbeat = typeof base.trigger === 'object' ? base.trigger.everyMs : undefined;
  for (const { snapshot, engine } of sortedJobs(jobs)) {
    const { job } = snapshot;
    if (base.seams.claim && base.seams.dispatch) {
      out.push(check('SCHEDULE_CLAIM_WITH_DISPATCH', 'warning', job,
        `Job "${job}" claims occurrences before dispatching them, so a failed dispatch loses that run.`,
        'Remove claim() and deduplicate in the broker with Occurrence.id.'));
    }
    if (engine === undefined) continue;
    if (snapshot.scope === 'tenant') {
      out.push(check('SCHEDULE_TENANT_JOB_NOT_SCHEDULED', 'warning', job,
        `Tenant job "${job}" has a calendar, but only trigger() with a tenantId can run it.`,
        "Register a global sweep job that calls schedule.trigger() per tenant, or declare this job 'external'."));
    } else if (base.trigger === 'auto' && !base.seams.claim && !base.seams.dispatch) {
      out.push(check('SCHEDULE_UNCOORDINATED_TIMER', 'info', job,
        `Job "${job}" runs in every process that serves this app.`,
        'For more than one replica, set claim() or dispatch() in createSchedule().'));
    }
    if (heartbeat !== undefined && snapshot.scope === 'global') {
      const gap = shortestGap(engine, now);
      if (heartbeat > gap) {
        out.push(check('SCHEDULE_HEARTBEAT_TOO_COARSE', 'warning', job,
          `Job "${job}" can fire every ${String(gap)}ms, but the heartbeat is ${String(heartbeat)}ms, so runs are coalesced.`,
          `Call tick() every ${String(gap)}ms or less and set trigger: { everyMs: ${String(gap)} }.`));
      }
    }
    const fields = engine.fields;
    if (fields === undefined) continue;
    if (fields.unevenStepMs !== undefined) {
      out.push(check('SCHEDULE_UNEVEN_STEP', 'info', job,
        `Job "${job}" uses a step that does not divide evenly, so the gap across the hour or day boundary is shorter.`,
        `Use { everyMs: ${String(fields.unevenStepMs)} } for an even interval.`));
    }
    if (engine.kind === 'fixed') {
      const hit = dstHit(engine, fields, now);
      if (hit !== undefined) {
        out.push(check('SCHEDULE_DST_ADJUSTED', 'info', job,
          `Job "${job}" falls in a clock change in ${engine.tz} at ${hit} local time.`,
          `Run schedule.explain('${job}', { from: '${hit.slice(0, 8)}01T00:00:00Z' }) to review it, or move the job outside the transition.`));
      }
    }
  }
  return out;
}
