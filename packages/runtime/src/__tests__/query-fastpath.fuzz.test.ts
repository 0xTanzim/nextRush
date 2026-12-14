import { describe, expect, it } from 'vitest';
import * as nullProtoMod from '../null-proto';
import { EMPTY_QUERY, parseQueryRange } from '../query';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

function refDecode(str: string): string {
  if (!str.includes('%') && !str.includes('+')) return str;
  try {
    return decodeURIComponent(str.replaceAll('+', ' '));
  } catch {
    return str;
  }
}

function referenceParseQuery(src: string, startOffset: number): Record<string, string | string[]> {
  const q = src.slice(startOffset);
  if (q.length === 0 || q.length > 2048) {
    return Object.create(null) as Record<string, string | string[]>;
  }
  const out = Object.create(null) as Record<string, string | string[]>;
  const parts = q.split('&');
  let count = 0;
  for (const part of parts) {
    if (part.length === 0 || count >= 256) continue;
    const eq = part.indexOf('=');
    const rawK = eq === -1 ? part : part.slice(0, eq);
    const rawV = eq === -1 ? '' : part.slice(eq + 1);
    const k = refDecode(rawK);
    if (!k) continue;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const v = eq === -1 ? '' : refDecode(rawV);
    const prev = out[k];
    if (prev === undefined) {
      out[k] = v;
    } else if (Array.isArray(prev)) {
      prev.push(v);
    } else {
      out[k] = [prev, v];
    }
    count++;
  }
  return out;
}

describe('Phase 0c-4 — ParamBox1/2 clean-query fast path differential fuzzing', () => {
  it('exposes ParamBox1/2 constructors via null-proto module with NULL_PROTO prototype', () => {
    const api = nullProtoMod as Record<string, unknown>;
    expect(typeof api.createParam1).toBe('function');
    expect(typeof api.createParam2).toBe('function');
    const p1 = (api.createParam1 as (k: string, v: string) => Record<string, string>)('q', 'bench');
    const p2 = (
      api.createParam2 as (k0: string, v0: string, k1: string, v1: string) => Record<string, string>
    )('include', 'items', 'currency', 'USD');
    expect(Object.getPrototypeOf(p1)).toBe(nullProtoMod.NULL_PROTO);
    expect(Object.getPrototypeOf(p2)).toBe(nullProtoMod.NULL_PROTO);
    expect({ ...p1 }).toEqual({ q: 'bench' });
    expect({ ...p2 }).toEqual({ include: 'items', currency: 'USD' });

    const blocked1 = (api.createParam1 as (k: string, v: string) => Record<string, string>)('__proto__', 'evil');
    const blocked2 = (
      api.createParam2 as (k0: string, v0: string, k1: string, v1: string) => Record<string, string>
    )('constructor', 'evil', 'prototype', 'bad');
    expect(Object.keys(blocked1)).toEqual([]);
    expect(Object.keys(blocked2)).toEqual([]);
    expect(({} as Record<string, unknown>)['evil']).toBeUndefined();
  });

  it('matches reference oracle across 1000 seeded differential fuzz cases (0..5 params, duplicates, denied, empty, encodings)', () => {
    const tokens = [
      'a',
      'b',
      'include',
      'currency',
      'q',
      'limit',
      '__proto__',
      'constructor',
      'prototype',
      '',
      'a%20b',
      'x+y',
      '%ZZ',
      '%2F',
    ];
    const values = ['', '1', '2', 'items', 'USD', 'hello%20world', 'one+two', '%ZZ', 'polluted'];
    const prefixes = ['/search?', '/api/v1/tenants/acme/orders/42?', ''];
    const rng = createRng(20261214);

    for (let run = 0; run < 1000; run++) {
      const pairCount = Math.floor(rng() * 6);
      const parts: string[] = [];
      for (let i = 0; i < pairCount; i++) {
        const k = pick(rng, tokens);
        const v = pick(rng, values);
        const hasEq = rng() < 0.85;
        parts.push(hasEq ? `${k}=${v}` : k);
      }
      const trailingAmp = rng() < 0.2;
      const prefix = pick(rng, prefixes);
      const qs = parts.join('&') + (trailingAmp ? '&' : '');
      const src = prefix + qs;
      const actual = parseQueryRange(src, prefix.length);
      const expected = referenceParseQuery(src, prefix.length);

      if (qs.length === 0) {
        expect(actual, `run=${run} ${src}`).toBe(EMPTY_QUERY);
      } else {
        expect(Object.getPrototypeOf(actual), `run=${run} ${src}`).toBe(nullProtoMod.NULL_PROTO);
      }
      expect({ ...actual }, `run=${run} ${src}`).toEqual({ ...expected });
      expect(Object.keys(actual).sort(), `run=${run} ${src}`).toEqual(Object.keys(expected).sort());
      expect((Object.prototype as Record<string, unknown>)['polluted']).toBeUndefined();
      expect((Object.prototype as Record<string, unknown>)['a']).toBeUndefined();
    }
  });

  it('handles explicit duplicate, denied prototype, empty-key, and malformed percent cases cleanly', () => {
    const cases = [
      'a=1&a=2',
      '__proto__=pwn&a=1',
      'a=1&__proto__=pwn',
      'constructor=bad&prototype=worse&ok=1',
      '=1',
      'a=1&=2',
      '&&',
      'a=1&',
      'a=%20&b=one+two',
      'a=%ZZ&b=%E0%A4%A',
    ];
    for (const c of cases) {
      const url = `/test?${c}`;
      const actual = parseQueryRange(url, 6);
      const expected = referenceParseQuery(url, 6);
      expect({ ...actual }, c).toEqual({ ...expected });
      expect(Object.getPrototypeOf(actual)).toBe(nullProtoMod.NULL_PROTO);
      expect((Object.prototype as Record<string, unknown>)['pwn']).toBeUndefined();
    }
  });

  it('keeps null-prototype safety against Object.prototype keys in 1-param, 2-param, and fallback paths', () => {
    const protoKeys = [
      'toString',
      'valueOf',
      'hasOwnProperty',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
      '__defineGetter__',
      '__defineSetter__',
      '__lookupGetter__',
      '__lookupSetter__',
    ];
    for (const key of protoKeys) {
      const single = parseQueryRange(`/${key}?${key}=safe`, key.length + 2);
      expect(Object.getPrototypeOf(single)).toBe(nullProtoMod.NULL_PROTO);
      expect(single[key]).toBe('safe');

      const pair = parseQueryRange(`/x?${key}=first&__proto__=blocked`, 3);
      expect(Object.getPrototypeOf(pair)).toBe(nullProtoMod.NULL_PROTO);
      expect(pair[key]).toBe('first');
      expect(Object.keys(pair)).toEqual([key]);

      const multi = parseQueryRange(`/x?${key}=one&other=two&constructor=bad&prototype=nope`, 3);
      expect(Object.getPrototypeOf(multi)).toBe(nullProtoMod.NULL_PROTO);
      expect({ ...multi }).toEqual({ [key]: 'one', other: 'two' });
    }
    expect(typeof ({}).toString).toBe('function');
    expect(typeof ({}).valueOf).toBe('function');
    expect(({} as Record<string, unknown>)['blocked']).toBeUndefined();
    expect(({} as Record<string, unknown>)['bad']).toBeUndefined();
  });
});
