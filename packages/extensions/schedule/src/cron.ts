import { echo, ScheduleError } from './errors.js';

export type DayMatch = 'any' | 'all';
export type ScheduleKind = 'fixed' | 'interval';

export const MINUTE = 0;
export const HOUR = 1;
export const DOM = 2;
export const MONTH = 3;
export const DOW = 4;

export interface CronFields {
  readonly bits: Int32Array;
  readonly kind: ScheduleKind;
  readonly dayMatch: DayMatch;
  readonly unevenStepMs: number | undefined;
}

interface FieldSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly names: readonly string[];
}

const FIELDS: readonly FieldSpec[] = [
  { name: 'minute', min: 0, max: 59, names: [] },
  { name: 'hour', min: 0, max: 23, names: [] },
  { name: 'day-of-month', min: 1, max: 31, names: [] },
  { name: 'month', min: 1, max: 12, names: 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ') },
  { name: 'day-of-week', min: 0, max: 7, names: 'SUN MON TUE WED THU FRI SAT'.split(' ') },
];

const PRESETS: ReadonlyMap<string, string> = new Map([
  ['@hourly', '0 * * * *'],
  ['@daily', '0 0 * * *'],
  ['@weekly', '0 0 * * 0'],
  ['@monthly', '0 0 1 * *'],
  ['@yearly', '0 0 1 1 *'],
]);

const MAX_MONTH_DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MAX_LENGTH = 256;

const QUARTZ_FIX =
  "Quartz extensions (?, L, W, #) are unsupported: use '*' or explicit days, or run a daily job that checks the date itself.";
const SIX_FIELD_FIX =
  'Drop the seconds field and use five fields. Use { everyMs: 10_000 } for sub-minute schedules.';

export function hasBit(bits: Int32Array, field: number, value: number): boolean {
  return ((bits[field * 2 + (value >> 5)] ?? 0) & (1 << (value & 31))) !== 0;
}

function setBit(bits: Int32Array, field: number, value: number): void {
  const i = field * 2 + (value >> 5);
  bits[i] = (bits[i] ?? 0) | (1 << (value & 31));
}

const isSpace = (c: number): boolean => c === 32 || c === 9;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isAlpha = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

function invalid(expr: string, why: string, fix?: string): ScheduleError {
  return new ScheduleError('SCHEDULE_INVALID_CRON', `Invalid cron ${echo(expr)}: ${why}`, fix === undefined ? {} : { fix });
}

function countFields(expr: string): number {
  let count = 0;
  let inField = false;
  for (let i = 0; i < expr.length; i++) {
    const space = isSpace(expr.charCodeAt(i));
    if (!space && !inField) count++;
    inField = !space;
  }
  return count;
}

function looksLikeQuartz(expr: string, from: number, field: number): boolean {
  for (let i = from; i < expr.length; i++) {
    const c = expr.charCodeAt(i);
    if (isSpace(c) || c === 44) break;
    if (c === 63 || c === 35) return true;
    if (field !== DOM && field !== DOW) continue;
    const upper = c & ~32;
    if (upper !== 76 && upper !== 87) continue;
    const prev = expr.charCodeAt(i - 1);
    const next = expr.charCodeAt(i + 1);
    if (i === from || !isAlpha(prev) || !isAlpha(next)) {
      if (i === from && isAlpha(next) && isAlpha(expr.charCodeAt(i + 2))) continue;
      return true;
    }
  }
  return false;
}

class Scanner {
  pos = 0;
  readonly bits = new Int32Array(10);
  interval = false;
  restricted = 0;
  unevenStepMs: number | undefined;
  readonly src: string;

  constructor(src: string) {
    this.src = src;
  }

  peek(): number {
    return this.src.charCodeAt(this.pos);
  }

  skipSpace(): void {
    while (isSpace(this.peek())) this.pos++;
  }

  fail(field: number, spec: FieldSpec, why: string): never {
    let from = this.pos;
    while (from > 0 && !isSpace(this.src.charCodeAt(from - 1)) && this.src.charCodeAt(from - 1) !== 44) from--;
    if (looksLikeQuartz(this.src, from, field)) throw invalid(this.src, `unsupported ${spec.name} syntax`, QUARTZ_FIX);
    throw invalid(
      this.src,
      `${spec.name} ${why}`,
      `Use ${spec.name} values from ${String(spec.min)} to ${String(spec.max)} with '*', ',', '-', or '/'.`
    );
  }

  number(field: number, spec: FieldSpec, min: number, max: number): number {
    if (!isDigit(this.peek())) this.fail(field, spec, 'expects a number');
    let value = 0;
    while (isDigit(this.peek())) {
      value = value * 10 + (this.peek() - 48);
      if (value > max) this.fail(field, spec, `exceeds ${String(max)}`);
      this.pos++;
    }
    if (value < min) this.fail(field, spec, `is below ${String(min)}`);
    return value;
  }

  value(field: number, spec: FieldSpec): number {
    if (!isAlpha(this.peek())) return this.number(field, spec, spec.min, spec.max);
    const start = this.pos;
    while (isAlpha(this.peek())) this.pos++;
    const index = spec.names.indexOf(this.src.slice(start, this.pos).toUpperCase());
    if (index < 0) {
      this.pos = start;
      this.fail(field, spec, 'has an unknown name');
    }
    return index + spec.min;
  }

  item(field: number, spec: FieldSpec): void {
    const star = this.peek() === 42;
    const ceiling = field === DOW ? 6 : spec.max;
    let lo: number;
    let hi: number;
    let ranged = star;
    if (star) {
      this.pos++;
      lo = spec.min;
      hi = ceiling;
      if (field <= HOUR) this.interval = true;
    } else {
      lo = this.value(field, spec);
      hi = lo;
      if (this.peek() === 45) {
        this.pos++;
        hi = this.value(field, spec);
        ranged = true;
        if (hi < lo) this.fail(field, spec, 'range is reversed');
      }
    }
    let step = 1;
    if (this.peek() === 47) {
      this.pos++;
      const span = ceiling - spec.min + 1;
      step = this.number(field, spec, 1, span);
      if (!ranged) hi = Math.max(lo, ceiling);
      if (field <= HOUR) {
        this.interval = true;
        if (star && span % step !== 0) this.unevenStepMs ??= step * (field === MINUTE ? 60_000 : 3_600_000);
      }
    }
    const end = this.peek();
    if (end !== 44 && !isSpace(end) && this.pos < this.src.length) this.fail(field, spec, 'has an unexpected character');
    for (let v = lo; v <= hi; v += step) setBit(this.bits, field, field === DOW ? v % 7 : v);
  }

  field(field: number, spec: FieldSpec): void {
    const start = this.pos;
    this.item(field, spec);
    while (this.peek() === 44) {
      this.pos++;
      this.item(field, spec);
    }
    const bareStar = this.pos - start === 1 && this.src.charCodeAt(start) === 42;
    if (!bareStar) this.restricted |= 1 << field;
  }
}

function reachable(bits: Int32Array): boolean {
  for (let m = 1; m <= 12; m++) {
    if (!hasBit(bits, MONTH, m)) continue;
    const days = MAX_MONTH_DAYS[m] ?? 0;
    for (let d = 1; d <= days; d++) if (hasBit(bits, DOM, d)) return true;
  }
  return false;
}

export function parseCronFields(expr: unknown, dayMatch: DayMatch | undefined): CronFields {
  if (typeof expr !== 'string') throw new ScheduleError('SCHEDULE_INVALID_CRON', `Invalid cron ${echo(expr)}: expected a string`);
  if (expr.length > MAX_LENGTH) throw invalid(expr, `longer than ${String(MAX_LENGTH)} characters`);
  const trimmed = expr.trim();
  let src = expr;
  if (trimmed.startsWith('@')) {
    const preset = PRESETS.get(trimmed.toLowerCase());
    if (preset === undefined) throw invalid(expr, 'unknown preset', `Use one of ${[...PRESETS.keys()].join(', ')}.`);
    src = preset;
  }
  const count = countFields(src);
  if (count === 6) throw invalid(expr, 'six fields are unsupported', SIX_FIELD_FIX);
  if (count === 7) throw invalid(expr, 'seven fields are unsupported', QUARTZ_FIX);
  if (count !== 5) throw invalid(expr, `expected 5 fields, got ${String(count)}`);

  const scanner = new Scanner(src);
  FIELDS.forEach((spec, field) => {
    scanner.skipSpace();
    scanner.field(field, spec);
  });

  const both = (1 << DOM) | (1 << DOW);
  const ambiguous = (scanner.restricted & both) === both;
  if (ambiguous && dayMatch === undefined) {
    throw new ScheduleError('SCHEDULE_AMBIGUOUS_DAY', `Cron ${echo(expr)} restricts both day-of-month and day-of-week`);
  }
  const mode: DayMatch = ambiguous && dayMatch === 'any' ? 'any' : 'all';
  if (mode === 'all' && !reachable(scanner.bits)) {
    throw new ScheduleError('SCHEDULE_UNREACHABLE_DATE', `Cron ${echo(expr)} selects days that never occur`);
  }
  return {
    bits: scanner.bits,
    kind: scanner.interval ? 'interval' : 'fixed',
    dayMatch: mode,
    unevenStepMs: scanner.unevenStepMs,
  };
}
