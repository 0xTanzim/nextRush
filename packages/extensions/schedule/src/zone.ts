import { setBoundedLru } from '@nextrush/http-codec/text';
import { echo, ScheduleError } from './errors.js';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

const MAX_ZONES = 128;
const MAX_CHUNKS = 512;
const CHUNK_MS = 16 * DAY_MS;
const SAMPLE_MS = 4 * DAY_MS;
const REACH_MS = 2 * DAY_MS;

const AREAS: ReadonlySet<string> = new Set(
  'Africa America Antarctica Arctic Asia Atlantic Australia Europe Indian Pacific'.split(' ')
);

export interface Transition {
  readonly at: number;
  readonly before: number;
  readonly after: number;
}

interface Chunk {
  readonly start: number;
  readonly offset: number;
  readonly transitions: readonly Transition[];
}

export interface Segment {
  readonly start: number;
  readonly end: number;
  readonly offset: number;
}

export interface Resolution {
  readonly at: number;
  readonly adjustment?: 'gap' | 'fold';
}

export interface Zone {
  readonly id: string;
  readonly formatter: Intl.DateTimeFormat | undefined;
  readonly chunks: Map<number, Chunk>;
}

const UTC: Zone = { id: 'UTC', formatter: undefined, chunks: new Map() };
const zones = new Map<string, Zone>();

export function cachedZoneCount(): number {
  return zones.size;
}

function isCanonicalShape(id: string): boolean {
  if (id.length > 64) return false;
  const parts = id.split('/');
  if (parts.length < 2 || parts.length > 3 || !AREAS.has(parts[0] ?? '')) return false;
  for (let p = 1; p < parts.length; p++) {
    const part = parts[p] ?? '';
    const head = part.charCodeAt(0);
    if (!(head >= 65 && head <= 90)) return false;
    for (let i = 1; i < part.length; i++) {
      const c = part.charCodeAt(i);
      const ok = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95 || c === 45;
      if (!ok) return false;
    }
  }
  return true;
}

export function getZone(id: unknown): Zone {
  if (id === 'UTC') return UTC;
  if (typeof id !== 'string' || !isCanonicalShape(id)) {
    throw new ScheduleError('SCHEDULE_INVALID_TZ', `Invalid time zone ${echo(id)}`);
  }
  let zone = zones.get(id);
  if (zone === undefined) {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: id,
        calendar: 'gregory',
        numberingSystem: 'latn',
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
      zone = { id, formatter, chunks: new Map() };
    } catch (cause) {
      throw new ScheduleError('SCHEDULE_INVALID_TZ', `Unknown time zone ${echo(id)}`, { cause });
    }
  }
  setBoundedLru(zones, id, zone, MAX_ZONES);
  return zone;
}

export function zoneOr(id: unknown, fallback: string): Zone {
  return getZone(id === undefined ? fallback : id);
}

function probe(formatter: Intl.DateTimeFormat, at: number): number {
  let y = 0;
  let mo = 0;
  let d = 0;
  let h = 0;
  let mi = 0;
  let s = 0;
  for (const part of formatter.formatToParts(at)) {
    switch (part.type) {
      case 'year': y = Number(part.value); break;
      case 'month': mo = Number(part.value); break;
      case 'day': d = Number(part.value); break;
      case 'hour': h = Number(part.value) % 24; break;
      case 'minute': mi = Number(part.value); break;
      case 'second': s = Number(part.value); break;
      default: break;
    }
  }
  return Date.UTC(y, mo - 1, d, h, mi, s) - at;
}

function findTransition(formatter: Intl.DateTimeFormat, lo: number, hi: number, before: number): number {
  let a = lo / 1000;
  let b = hi / 1000;
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2);
    if (probe(formatter, mid * 1000) === before) a = mid;
    else b = mid;
  }
  return b * 1000;
}

function chunkAt(zone: Zone, formatter: Intl.DateTimeFormat, index: number): Chunk {
  const cached = zone.chunks.get(index);
  if (cached !== undefined) return cached;
  const start = index * CHUNK_MS;
  const offset = probe(formatter, start);
  const transitions: Transition[] = [];
  let current = offset;
  for (let t = start; t < start + CHUNK_MS; t += SAMPLE_MS) {
    const next = probe(formatter, t + SAMPLE_MS);
    if (next === current) continue;
    const at = findTransition(formatter, t, t + SAMPLE_MS, current);
    if (at < start + CHUNK_MS) transitions.push({ at, before: current, after: next });
    current = next;
  }
  const chunk = { start, offset, transitions };
  setBoundedLru(zone.chunks, index, chunk, MAX_CHUNKS);
  return chunk;
}

export function segmentAt(zone: Zone, at: number): Segment {
  if (zone.formatter === undefined) return { start: -Infinity, end: Infinity, offset: 0 };
  const chunk = chunkAt(zone, zone.formatter, Math.floor(at / CHUNK_MS));
  let start = chunk.start;
  let offset = chunk.offset;
  for (const tr of chunk.transitions) {
    if (tr.at > at) return { start, end: tr.at, offset };
    start = tr.at;
    offset = tr.after;
  }
  return { start, end: chunk.start + CHUNK_MS, offset };
}

export function offsetAt(zone: Zone, at: number): number {
  return segmentAt(zone, at).offset;
}

function segmentsBetween(zone: Zone, from: number, to: number): Segment[] {
  const out: Segment[] = [];
  let seg = segmentAt(zone, from);
  let start = seg.start;
  while (seg.end <= to) {
    const next = segmentAt(zone, seg.end);
    if (next.offset !== seg.offset) {
      out.push({ start, end: seg.end, offset: seg.offset });
      start = seg.end;
    }
    seg = next;
  }
  out.push({ start, end: seg.end, offset: seg.offset });
  return out;
}

export function transitionsBetween(zone: Zone, from: number, to: number): Transition[] {
  if (zone.formatter === undefined) return [];
  const segs = segmentsBetween(zone, from, to);
  const out: Transition[] = [];
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1];
    const b = segs[i];
    if (a !== undefined && b !== undefined) out.push({ at: b.start, before: a.offset, after: b.offset });
  }
  return out;
}

export function offsetRange(zone: Zone, at: number): { readonly min: number; readonly max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const seg of segmentsBetween(zone, at - REACH_MS, at + REACH_MS)) {
    min = Math.min(min, seg.offset);
    max = Math.max(max, seg.offset);
  }
  return { min, max };
}

export function resolveWall(zone: Zone, wall: number): Resolution {
  if (zone.formatter === undefined) return { at: wall };
  const segs = segmentsBetween(zone, wall - REACH_MS, wall + REACH_MS);
  let first: number | undefined;
  let prev: Segment | undefined;
  for (const seg of segs) {
    const at = wall - seg.offset;
    if (at >= seg.start && at < seg.end) {
      if (first !== undefined) return { at: first, adjustment: 'fold' };
      first = at;
    } else if (first === undefined && prev !== undefined && wall >= prev.end + prev.offset && wall < seg.start + seg.offset) {
      return { at: seg.start, adjustment: 'gap' };
    }
    prev = seg;
  }
  return { at: first ?? wall - offsetAt(zone, wall) };
}

const pad = (n: number): string => (n < 10 ? `0${String(n)}` : String(n));

export function formatWall(wall: number): string {
  const d = new Date(wall);
  return `${String(d.getUTCFullYear())}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function formatOffset(offset: number): string {
  const total = Math.round(Math.abs(offset) / MINUTE_MS);
  return `${offset < 0 ? '-' : '+'}${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
