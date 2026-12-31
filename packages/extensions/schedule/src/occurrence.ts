import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { hasCtlChar } from '@nextrush/http-codec/text';
import { isInstant, parseWall } from './engine.js';
import { echo, ScheduleError } from './errors.js';
import { DAY_MS, getZone } from './zone.js';

export interface Occurrence {
  readonly v: 1;
  readonly id: string;
  readonly job: string;
  readonly scheduledAt: number;
  readonly slot: string;
  readonly tz: string;
  readonly tenantId?: string;
  readonly key?: string;
}

const K = Int32Array.from(
  ('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 ' +
    'e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 ' +
    '27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 ' +
    '19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2').split(' '),
  (hex) => parseInt(hex, 16)
);
const IV = Int32Array.from('6a09e667 bb67ae85 3c6ef372 a54ff53a 510e527f 9b05688c 1f83d9ab 5be0cd19'.split(' '), (hex) => parseInt(hex, 16));
const encoder = new TextEncoder();
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
const word = (a: Int32Array, i: number): number => a[i] ?? 0;

function sha256Prefix(input: string): string {
  const data = encoder.encode(input);
  const size = ((data.length + 72) >> 6) << 6;
  const view = new DataView(new ArrayBuffer(size));
  new Uint8Array(view.buffer).set(data);
  view.setUint8(data.length, 0x80);
  view.setUint32(size - 4, data.length * 8);
  const state = IV.slice();
  const w = new Int32Array(64);
  const v = new Int32Array(8);
  for (let off = 0; off < size; off += 64) {
    v.set(state);
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = view.getInt32(off + i * 4);
      else {
        const x = word(w, i - 15);
        const y = word(w, i - 2);
        w[i] = word(w, i - 16) + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + word(w, i - 7) + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10));
      }
      const a = word(v, 0);
      const b = word(v, 1);
      const c = word(v, 2);
      const e = word(v, 4);
      const t1 = (word(v, 7) + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & word(v, 5)) ^ (~e & word(v, 6))) + word(K, i) + word(w, i)) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      v.copyWithin(1, 0, 7);
      v[4] = word(v, 4) + t1;
      v[0] = t1 + t2;
    }
    for (let i = 0; i < 8; i++) state[i] = word(state, i) + word(v, i);
  }
  let hex = '';
  for (let i = 0; i < 4; i++) hex += (word(state, i) >>> 0).toString(16).padStart(8, '0');
  return hex;
}

function sanitizeJob(job: string): string {
  let out = '';
  for (let i = 0; i < job.length && i < 44; i++) {
    const c = job.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
    out += ok ? job.charAt(i) : '-';
  }
  return out;
}

export function occurrenceId(job: string, tenantId: string | undefined, key: string | undefined, slot: string): string {
  return `nr_${sanitizeJob(job)}_${sha256Prefix(JSON.stringify([job, tenantId ?? null, key ?? null, slot]))}`;
}

export function isIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    !hasCtlChar(value) &&
    !isForbiddenProtoKey(value)
  );
}

export function createOccurrence(input: Omit<Occurrence, 'v' | 'id'>): Occurrence {
  const { job, scheduledAt, slot, tz, tenantId, key } = input;
  return Object.freeze({
    v: 1,
    id: occurrenceId(job, tenantId, key, slot),
    job,
    scheduledAt,
    slot,
    tz,
    ...(tenantId === undefined ? {} : { tenantId }),
    ...(key === undefined ? {} : { key }),
  });
}

export function invalidMessage(why: string, cause?: unknown): ScheduleError {
  return new ScheduleError('SCHEDULE_INVALID_MESSAGE', `Invalid occurrence message: ${why}`, cause === undefined ? {} : { cause });
}

function readFields(message: unknown, allowed: ReadonlySet<string>): Map<string, unknown> {
  if (typeof message !== 'object' || message === null) throw invalidMessage(`expected an object, got ${echo(message)}`);
  const fields = new Map<string, unknown>();
  try {
    const proto: unknown = Object.getPrototypeOf(message);
    if (proto !== Object.prototype && proto !== null) throw invalidMessage('expected a plain object');
    const keys = Reflect.ownKeys(message);
    if (keys.length > allowed.size) throw invalidMessage('too many fields');
    for (const key of keys) {
      if (typeof key !== 'string' || !allowed.has(key)) throw invalidMessage(`unexpected field ${echo(key)}`);
      const desc = Object.getOwnPropertyDescriptor(message, key);
      if (desc === undefined || !Object.hasOwn(desc, 'value')) throw invalidMessage(`field ${key} must be a data property`);
      fields.set(key, desc.value);
    }
  } catch (cause) {
    if (cause instanceof ScheduleError) throw cause;
    throw invalidMessage('unreadable object', cause);
  }
  return fields;
}

function requireIdentifier(fields: Map<string, unknown>, name: string): string {
  const value = fields.get(name);
  if (!isIdentifier(value)) throw invalidMessage(`${name} must be a non-empty identifier of at most 128 characters`);
  return value;
}

function optionalIdentifier(fields: Map<string, unknown>, name: string): string | undefined {
  return fields.has(name) ? requireIdentifier(fields, name) : undefined;
}

function requireZone(value: unknown): string {
  try {
    return getZone(value).id;
  } catch (cause) {
    throw invalidMessage(`unsupported tz ${echo(value)}`, cause);
  }
}

const FIELDS: ReadonlySet<string> = new Set(['v', 'id', 'job', 'scheduledAt', 'slot', 'tz', 'tenantId', 'key']);

function slotMatches(slot: unknown, at: number): slot is string {
  if (typeof slot !== 'string' || slot.length > 20) return false;
  if (slot.startsWith('@')) return slot === `@${String(at)}`;
  // Wall slots tolerate drift so queued work survives time zone database updates.
  return slot.length === 16 && Math.abs(parseWall(slot) - at) <= 2 * DAY_MS;
}

export function validateOccurrenceMessage(message: unknown): Occurrence {
  const fields = readFields(message, FIELDS);
  if (fields.get('v') !== 1) throw invalidMessage('v must be 1');
  const job = requireIdentifier(fields, 'job');
  const scheduledAt = fields.get('scheduledAt');
  if (!isInstant(scheduledAt)) throw invalidMessage('scheduledAt must be epoch milliseconds');
  const slot = fields.get('slot');
  if (!slotMatches(slot, scheduledAt)) throw invalidMessage(`slot ${echo(slot)} does not match scheduledAt`);
  const tz = requireZone(fields.get('tz'));
  const occurrence = createOccurrence({
    job,
    scheduledAt,
    slot,
    tz,
    tenantId: optionalIdentifier(fields, 'tenantId'),
    key: optionalIdentifier(fields, 'key'),
  });
  if (fields.get('id') !== occurrence.id) throw invalidMessage('id does not match the occurrence');
  return occurrence;
}
