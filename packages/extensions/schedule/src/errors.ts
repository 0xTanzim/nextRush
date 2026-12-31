import { NextRushError } from '@nextrush/errors';

const CATALOG = {
  SCHEDULE_INVALID_CRON: [400, "Use a five-field cron expression such as '0 9 * * MON-FRI'."],
  SCHEDULE_AMBIGUOUS_DAY: [
    400,
    "Set { dayMatch: 'all' } to require both day fields or { dayMatch: 'any' } to accept either one.",
  ],
  SCHEDULE_UNREACHABLE_DATE: [400, 'Choose a day that exists in the selected months, or widen the day and month fields.'],
  SCHEDULE_INVALID_TZ: [400, "Use 'UTC' or a canonical IANA zone such as 'Asia/Dhaka' or 'Europe/Berlin'."],
  SCHEDULE_INVALID_INSTANT: [
    400,
    "Pass integer epoch milliseconds or an ISO 8601 string with an offset, such as '2027-01-01T09:00:00Z'.",
  ],
  SCHEDULE_INVALID_OPTIONS: [400, 'Correct the named option and retry.'],
  SCHEDULE_DUPLICATE_JOB: [409, 'Give each job a unique name in schedule.cron().'],
  SCHEDULE_UNKNOWN_JOB: [404, 'Register the job with schedule.cron() before using it; inspect() lists registered jobs.'],
  SCHEDULE_INVALID_MESSAGE: [400, 'Pass the unmodified Occurrence object produced by dispatch(); parse JSON strings first.'],
  SCHEDULE_TENANT_REQUIRED: [400, "Pass tenantId for jobs registered with { scope: 'tenant' }."],
  SCHEDULE_TENANT_MISMATCH: [500, 'Make tenants.resolve() return the tenant whose tenantId equals the requested id.'],
  SCHEDULE_STOPPED: [503, 'Send new work to a live scheduler instance, or wait for setup() to bind this one again.'],
  SCHEDULE_TICK_FAILED: [500, 'Inspect error.cause for each failed job and retry the same window if the work is idempotent.'],
  SCHEDULE_CLAIM_FAILED: [503, 'Restore the claim store and make claim() resolve to true or false.'],
  SCHEDULE_ABORTED: [503, 'Retry the occurrence if it is still needed.'],
  SCHEDULE_TIMEOUT: [504, 'Honor run.signal in the handler or raise timeoutMs for this job.'],
  SCHEDULE_DRAIN_TIMEOUT: [504, 'Honor run.signal in the handler or raise drainTimeoutMs.'],
  SCHEDULE_ALREADY_BOUND: [409, 'Create one scheduler per application with createSchedule().'],
} as const satisfies Record<string, readonly [number, string]>;

export type ScheduleErrorCode = keyof typeof CATALOG;

const RETRYABLE: ReadonlySet<ScheduleErrorCode> = new Set<ScheduleErrorCode>([
  'SCHEDULE_STOPPED',
  'SCHEDULE_TICK_FAILED',
  'SCHEDULE_CLAIM_FAILED',
  'SCHEDULE_ABORTED',
  'SCHEDULE_TIMEOUT',
]);

export interface ScheduleErrorOptions {
  readonly fix?: string;
  readonly cause?: unknown;
  readonly details?: Record<string, unknown>;
}

export class ScheduleError extends NextRushError {
  declare readonly code: ScheduleErrorCode;
  declare readonly fix: string;

  constructor(code: ScheduleErrorCode, message: string, options: ScheduleErrorOptions = {}) {
    const [status, fix] = CATALOG[code];
    super(message, {
      code,
      status,
      fix: options.fix ?? fix,
      retryable: RETRYABLE.has(code),
      cause: options.cause,
      details: options.details,
    });
    this.name = 'ScheduleError';
  }
}

const MAX_ECHO = 64;

export function echo(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return `<${value === null ? 'null' : typeof value}>`;
  let out = '';
  const end = Math.min(value.length, MAX_ECHO);
  for (let i = 0; i < end; i++) {
    const c = value.charCodeAt(i);
    out += c >= 0x20 && c < 0x7f && c !== 0x22 && c !== 0x5c ? value.charAt(i) : '?';
  }
  return `"${out}${value.length > MAX_ECHO ? '...' : ''}"`;
}

export function invalidOption(name: string, value: unknown, fix: string): ScheduleError {
  return new ScheduleError('SCHEDULE_INVALID_OPTIONS', `Invalid ${name}: ${echo(value)}`, { fix });
}

export function oneOf<T extends string>(name: string, value: unknown, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) {
    throw invalidOption(name, value, `Set ${name} to ${allowed.map((a) => `'${a}'`).join(' or ')}.`);
  }
  return match;
}

export function duration(name: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw invalidOption(name, value, `Set ${name} to an integer between ${String(min)} and ${String(max)}.`);
  }
  return value;
}
