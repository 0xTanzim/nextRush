import { DOM, DOW, hasBit, HOUR, MINUTE, MONTH, parseCronFields, type CronFields, type DayMatch, type ScheduleKind } from './cron.js';
import { echo, oneOf, ScheduleError } from './errors.js';
import { DAY_MS, formatWall, zoneOr, HOUR_MS, MINUTE_MS, offsetRange, resolveWall, segmentAt, type Zone } from './zone.js';

export type Instant = number | string;

export interface EveryMs {
  readonly everyMs: number;
}

export interface Slot {
  readonly at: number;
  readonly slot: string;
  readonly adjustment?: 'gap' | 'fold';
}

export interface CronOptions {
  readonly tz?: string;
  readonly dayMatch?: DayMatch;
}

export interface CronSchedule {
  readonly kind: ScheduleKind;
  readonly tz: string;
  readonly next: (after: Instant) => Slot;
  readonly previous: (atOrBefore: Instant) => Slot;
}

export interface Engine extends CronSchedule {
  readonly zone: Zone;
  readonly fields: CronFields | undefined;
  readonly everyMs: number | undefined;
  find(at: number, dir: 1 | -1): Slot | undefined;
}

export const MIN_INSTANT = Date.UTC(1900, 0, 1);
export const MAX_INSTANT = Date.UTC(9900, 0, 1);
export const MAX_EVERY_MS = 366 * 9 * DAY_MS;
const HORIZON_MS = 9 * 366 * DAY_MS;

export function isInstant(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_INSTANT && value <= MAX_INSTANT;
}

function digits(s: string, from: number, len: number): number {
  let v = 0;
  for (let i = from; i < from + len; i++) {
    const c = s.charCodeAt(i);
    if (!(c >= 48 && c <= 57)) return Number.NaN;
    v = v * 10 + (c - 48);
  }
  return v;
}

export function parseWall(s: string): number {
  if (s.charAt(4) !== '-' || s.charAt(7) !== '-' || s.charAt(10) !== 'T' || s.charAt(13) !== ':') return Number.NaN;
  const y = digits(s, 0, 4);
  const mo = digits(s, 5, 2);
  const d = digits(s, 8, 2);
  const h = digits(s, 11, 2);
  const mi = digits(s, 14, 2);
  if (!(mo >= 1 && mo <= 12 && d >= 1 && h <= 23 && mi <= 59)) return Number.NaN;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  return new Date(wall).getUTCDate() === d ? wall : Number.NaN;
}

function parseIso(s: string): number {
  if (s.length < 17 || s.length > 40) return Number.NaN;
  let t = parseWall(s);
  let i = 16;
  if (s.charAt(i) === ':') {
    const sec = digits(s, i + 1, 2);
    if (!(sec <= 59)) return Number.NaN;
    t += sec * 1000;
    i += 3;
    if (s.charAt(i) === '.') {
      i++;
      let n = 0;
      while (n < 10 && !Number.isNaN(digits(s, i + n, 1))) n++;
      if (n === 0 || n > 9) return Number.NaN;
      t += digits(`${s.slice(i, i + n)}00`, 0, 3);
      i += n;
    }
  }
  const zone = s.slice(i);
  if (zone === 'Z') return t;
  const sign = zone.charAt(0);
  if (zone.length !== 6 || (sign !== '+' && sign !== '-') || zone.charAt(3) !== ':') return Number.NaN;
  const oh = digits(zone, 1, 2);
  const om = digits(zone, 4, 2);
  if (!(oh <= 23 && om <= 59)) return Number.NaN;
  const offset = oh * HOUR_MS + om * MINUTE_MS;
  return sign === '+' ? t - offset : t + offset;
}

function readInstant(value: unknown): number | undefined {
  const t = typeof value === 'string' ? parseIso(value) : value;
  return isInstant(t) ? t + 0 : undefined;
}

export function toInstant(value: unknown): number {
  const t = readInstant(value);
  if (t === undefined) throw new ScheduleError('SCHEDULE_INVALID_INSTANT', `Invalid instant ${echo(value)}`);
  return t;
}

function dayMatches(f: CronFields, day: number, weekday: number): boolean {
  const dom = hasBit(f.bits, DOM, day);
  const dow = hasBit(f.bits, DOW, weekday);
  return f.dayMatch === 'any' ? dom || dow : dom && dow;
}

function seek(f: CronFields, field: number, from: number, lo: number, hi: number, dir: 1 | -1): number {
  for (let v = from; v >= lo && v <= hi; v += dir) if (hasBit(f.bits, field, v)) return v;
  return -1;
}

const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function seekWall(f: CronFields, from: number, limit: number, dir: 1 | -1): number | undefined {
  const start = new Date(from);
  let y = start.getUTCFullYear();
  let mo = start.getUTCMonth() + 1;
  let d = start.getUTCDate();
  let h = start.getUTCHours();
  let mi = start.getUTCMinutes();
  const firstH = dir > 0 ? 0 : 23;
  const firstMi = dir > 0 ? 0 : 59;

  for (;;) {
    if (dir > 0 ? Date.UTC(y, mo - 1, 1) > limit : Date.UTC(y, mo, 1) <= limit) return undefined;
    const month = seek(f, MONTH, mo, 1, 12, dir);
    if (month < 0) {
      y += dir;
      mo = dir > 0 ? 1 : 12;
      d = dir > 0 ? 1 : 31;
      h = firstH;
      mi = firstMi;
      continue;
    }
    const len = daysIn(y, month);
    if (month !== mo) {
      mo = month;
      d = dir > 0 ? 1 : len;
      h = firstH;
      mi = firstMi;
    }
    for (; d >= 1 && d <= len; d += dir) {
      const midnight = Date.UTC(y, mo - 1, d);
      if (dayMatches(f, d, new Date(midnight).getUTCDay())) {
        for (let hour = seek(f, HOUR, h, 0, 23, dir); hour >= 0; hour = seek(f, HOUR, hour + dir, 0, 23, dir)) {
          const minute = seek(f, MINUTE, hour === h ? mi : firstMi, 0, 59, dir);
          if (minute >= 0) {
            const wall = midnight + hour * HOUR_MS + minute * MINUTE_MS;
            return (wall - limit) * dir > 0 ? undefined : wall;
          }
          if (hour + dir < 0) break;
        }
      }
      h = firstH;
      mi = firstMi;
    }
    h = firstH;
    mi = firstMi;
    mo += dir;
    if (mo > 12 || mo < 1) {
      y += dir;
      mo = dir > 0 ? 1 : 12;
    }
    d = dir > 0 ? 1 : daysIn(y, mo);
  }
}

const floorMinute = (t: number): number => Math.floor(t / MINUTE_MS) * MINUTE_MS;
const ceilMinute = (t: number): number => Math.ceil(t / MINUTE_MS) * MINUTE_MS;

function fixedSlot(wall: number, at: number, adjustment: 'gap' | 'fold' | undefined): Slot {
  const slot = formatWall(wall);
  return adjustment === undefined ? { at, slot } : { at, slot, adjustment };
}

export function epochSlot(at: number): Slot {
  return { at, slot: `@${String(at)}` };
}

function findFixed(f: CronFields, zone: Zone, t: number, dir: 1 | -1): Slot | undefined {
  const range = offsetRange(zone, t);
  let wall = dir > 0 ? floorMinute(t + range.min) + MINUTE_MS : floorMinute(t + range.max);
  const limit = wall + dir * HORIZON_MS;
  for (;;) {
    const found = seekWall(f, wall, limit, dir);
    if (found === undefined) return undefined;
    const r = resolveWall(zone, found);
    if (dir > 0 ? r.at > t : r.at <= t) {
      if (dir > 0 || r.at !== segmentAt(zone, r.at).start) return fixedSlot(found, r.at, r.adjustment);
      let earliest = found;
      let adjustment = r.adjustment;
      for (;;) {
        const prior = seekWall(f, earliest - MINUTE_MS, earliest - 2 * DAY_MS, -1);
        if (prior === undefined) break;
        const p = resolveWall(zone, prior);
        if (p.at !== r.at) break;
        earliest = prior;
        adjustment = p.adjustment;
      }
      return fixedSlot(earliest, r.at, adjustment);
    }
    wall = found + dir * MINUTE_MS;
  }
}

function findInterval(f: CronFields, zone: Zone, t: number, dir: 1 | -1): Slot | undefined {
  const limit = t + dir * HORIZON_MS;
  let cursor = dir > 0 ? t + 1 : t;
  while ((cursor - limit) * dir <= 0) {
    const seg = segmentAt(zone, cursor);
    const off = seg.offset;
    if (dir > 0) {
      const end = Math.min(seg.end - 1, limit);
      const found = seekWall(f, ceilMinute(cursor + off), end + off, dir);
      if (found !== undefined) return epochSlot(found - off);
      cursor = seg.end;
    } else {
      const begin = Math.max(seg.start, limit);
      const found = seekWall(f, floorMinute(cursor + off), begin + off, dir);
      if (found !== undefined) return epochSlot(found - off);
      cursor = seg.start - 1;
    }
  }
  return undefined;
}

export function readEveryMs(value: unknown): number {
  const every = typeof value === 'object' && value !== null ? (value as { everyMs?: unknown }).everyMs : undefined;
  if (typeof every !== 'number' || !Number.isInteger(every) || every < 1000 || every > MAX_EVERY_MS) {
    throw new ScheduleError('SCHEDULE_INVALID_CRON', `Invalid everyMs ${echo(every)}`, {
      fix: 'Set everyMs to an integer number of milliseconds between 1000 and nine years, such as { everyMs: 10_000 }.',
    });
  }
  return every;
}

export function buildEngine(when: unknown, options: CronOptions = {}): Engine {
  const dayMatch = options.dayMatch === undefined ? undefined : oneOf<DayMatch>('dayMatch', options.dayMatch, ['any', 'all'], 'all');
  const zone = zoneOr(options.tz, 'UTC');
  const isEvery = typeof when === 'object' && when !== null && Object.hasOwn(when, 'everyMs');
  const everyMs = isEvery ? readEveryMs(when) : undefined;
  const fields = isEvery ? undefined : parseCronFields(when, dayMatch);
  const kind: ScheduleKind = fields?.kind ?? 'interval';

  const find = (t: number, dir: 1 | -1): Slot | undefined => {
    let slot: Slot | undefined;
    if (everyMs !== undefined) {
      const floor = Math.floor(t / everyMs) * everyMs;
      slot = epochSlot(dir > 0 ? floor + everyMs : floor + 0);
    } else if (fields !== undefined) {
      slot = kind === 'fixed' ? findFixed(fields, zone, t, dir) : findInterval(fields, zone, t, dir);
    }
    return slot !== undefined && isInstant(slot.at) ? slot : undefined;
  };
  const must = (value: Instant, dir: 1 | -1): Slot => {
    const slot = find(toInstant(value), dir);
    if (slot === undefined) {
      throw new ScheduleError('SCHEDULE_UNREACHABLE_DATE', 'No occurrence exists within the nine-year search horizon');
    }
    return slot;
  };
  return {
    kind,
    tz: zone.id,
    zone,
    fields,
    everyMs,
    find,
    next: (after) => must(after, 1),
    previous: (atOrBefore) => must(atOrBefore, -1),
  };
}

export function parseCron(expr: string | EveryMs, options?: CronOptions): CronSchedule {
  const { kind, tz, next, previous } = buildEngine(expr, options);
  return Object.freeze({ kind, tz, next, previous });
}
