import { describe, expect, it } from 'vitest';
import { headersToRecord } from '../headers';

function makeBunLikeHeaders(init: [string, string][]): Headers {
  const h = new Headers(init);
  (h as unknown as { toJSON: () => Record<string, string | string[]> }).toJSON = () => {
    const out: Record<string, string | string[]> = {};
    h.forEach((value, key) => {
      if (key === 'set-cookie') return;
      out[key] = value;
    });
    const cookies = h.getSetCookie();
    if (cookies.length > 0) {
      out['set-cookie'] = cookies;
    }
    return out;
  };
  return h;
}

describe('Phase 0c-2 — LazyHeadersTarget monomorphic Proxy contract', () => {
  it('supports Object.freeze and Object.seal with h === undefined guard and zero symbol leaks', () => {
    const rec = headersToRecord(
      makeBunLikeHeaders([
        ['x-a', 'alpha'],
        ['x-b', 'beta'],
        ['set-cookie', 's=1'],
      ])
    );

    expect(Object.getOwnPropertySymbols(rec)).toEqual([]);

    const frozen = Object.freeze(rec);
    expect(frozen).toBe(rec);
    expect(Object.isFrozen(rec)).toBe(true);
    expect(Object.isSealed(rec)).toBe(true);
    expect(Object.getOwnPropertySymbols(rec)).toEqual([]);
    expect(rec['x-a']).toBe('alpha');
    expect(rec['x-b']).toBe('beta');
    expect(rec['set-cookie']).toBe('s=1');
    expect('x-a' in rec).toBe(true);
    expect('X-A' in rec).toBe(false);
    expect(rec['X-A']).toBeUndefined();
    expect({ ...rec }).toEqual({ 'x-a': 'alpha', 'x-b': 'beta', 'set-cookie': 's=1' });
    expect(Object.keys(rec).sort()).toEqual(['set-cookie', 'x-a', 'x-b']);
    expect(() => {
      (rec as Record<string, unknown>)['x-new'] = 'nope';
    }).toThrow(TypeError);

    const sealed = headersToRecord(makeBunLikeHeaders([['x-only', '1']]));
    Object.seal(sealed);
    expect(Object.isSealed(sealed)).toBe(true);
    expect(Object.getOwnPropertySymbols(sealed)).toEqual([]);
    expect(sealed['x-only']).toBe('1');
    expect(Object.keys(sealed)).toEqual(['x-only']);
    (sealed as Record<string, unknown>)['x-only'] = '2';
    expect(sealed['x-only']).toBe('2');
    expect(() => {
      (sealed as Record<string, unknown>)['x-extra'] = 'nope';
    }).toThrow(TypeError);
  });

  it('persists pre-materialization set, delete, and Object.defineProperty into subsequent enumeration and freeze', () => {
    const rSet = headersToRecord(makeBunLikeHeaders([['x-keep', 'v1']]));
    (rSet as Record<string, unknown>)['x-added'] = 'v2';
    expect(Object.getOwnPropertySymbols(rSet)).toEqual([]);
    expect(Object.keys(rSet).sort()).toEqual(['x-added', 'x-keep']);
    expect({ ...rSet }).toEqual({ 'x-keep': 'v1', 'x-added': 'v2' });

    const rDel = headersToRecord(
      makeBunLikeHeaders([
        ['x-keep', 'v1'],
        ['x-drop', 'bye'],
      ])
    );
    expect(delete (rDel as Record<string, unknown>)['x-drop']).toBe(true);
    expect('x-drop' in rDel).toBe(false);
    expect(rDel['x-drop']).toBeUndefined();
    expect({ ...rDel }).toEqual({ 'x-keep': 'v1' });

    const rDef = headersToRecord(makeBunLikeHeaders([['x-keep', 'v1']]));
    Object.defineProperty(rDef, 'x-defined', {
      value: 'def',
      enumerable: true,
      configurable: true,
      writable: true,
    });
    expect(rDef['x-defined']).toBe('def');
    expect(Object.keys(rDef).sort()).toEqual(['x-defined', 'x-keep']);
    Object.freeze(rDef);
    expect(Object.isFrozen(rDef)).toBe(true);
    expect(rDef['x-defined']).toBe('def');

    const rNonEnumConfig = headersToRecord(makeBunLikeHeaders([['x-keep', 'v1']]));
    Object.defineProperty(rNonEnumConfig, 'hidden-cfg', {
      value: 'secret',
      enumerable: false,
      configurable: true,
      writable: true,
    });
    expect(Object.keys(rNonEnumConfig)).toEqual(['x-keep']);
    expect(() => Object.freeze(rNonEnumConfig)).not.toThrow();
    expect(Object.isFrozen(rNonEnumConfig)).toBe(true);
    expect(rNonEnumConfig['hidden-cfg']).toBe('secret');

    const rNonEnumSealed = headersToRecord(makeBunLikeHeaders([['x-keep', 'v1']]));
    Object.defineProperty(rNonEnumSealed, 'hidden-fixed', {
      value: 'locked',
      enumerable: false,
      configurable: false,
      writable: false,
    });
    expect(() => Object.keys(rNonEnumSealed)).not.toThrow();
    expect(Object.keys(rNonEnumSealed)).toEqual(['x-keep']);
    expect(() => Object.freeze(rNonEnumSealed)).not.toThrow();
    expect(Object.isFrozen(rNonEnumSealed)).toBe(true);
    expect(rNonEnumSealed['hidden-fixed']).toBe('locked');
  });

  it('matches Deno forEach parity on 0/1/2+ set-cookie, duplicate folding, uppercase rejection, and invalid RFC header names', () => {
    const pairs0: [string, string][] = [
      ['x-dup', 'one'],
      ['x-dup', 'two'],
      ['123', 'numeric'],
    ];
    const pairs1: [string, string][] = [...pairs0, ['set-cookie', 'a=1; HttpOnly']];
    const pairs2: [string, string][] = [
      ...pairs1,
      ['set-cookie', 'b=2; Path=/'],
    ];

    for (const pairs of [pairs0, pairs1, pairs2]) {
      const bunRec = headersToRecord(makeBunLikeHeaders(pairs));
      const denoRec = headersToRecord(new Headers(pairs));

      expect(bunRec['x-dup']).toBe('one, two');
      expect(bunRec['x-dup']).toBe(denoRec['x-dup']);
      expect(bunRec['123']).toBe(denoRec['123']);
      expect(bunRec['set-cookie']).toEqual(denoRec['set-cookie']);

      expect(bunRec['X-DUP']).toBeUndefined();
      expect('X-DUP' in bunRec).toBe(false);
      expect(bunRec['bad header\r\n']).toBeUndefined();
      expect('bad header\r\n' in bunRec).toBe(false);
      expect(bunRec['x\0y']).toBeUndefined();
      expect('x\0y' in bunRec).toBe(false);
      expect({ ...bunRec }).toEqual({ ...denoRec });
      expect(Object.keys(bunRec).sort()).toEqual(Object.keys(denoRec).sort());
      expect(Object.getPrototypeOf(bunRec)).toBe(Object.getPrototypeOf(denoRec));
      expect(Object.getOwnPropertySymbols(bunRec)).toEqual([]);
    }
  });

  it('preserves caller-defined Symbols across ownKeys, spread, Freeze, while isolating internal proxy symbols', () => {
    const rec = headersToRecord(makeBunLikeHeaders([['x-a', 'alpha']]));
    const userSymCfg = Symbol('user-cfg');
    const userSymFixed = Symbol('user-fixed');

    Object.defineProperty(rec, userSymCfg, {
      value: 'cfg-val',
      enumerable: true,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(rec, userSymFixed, {
      value: 'fixed-val',
      enumerable: false,
      configurable: false,
      writable: false,
    });

    expect((rec as unknown as Record<symbol, unknown>)[userSymCfg]).toBe('cfg-val');
    expect((rec as unknown as Record<symbol, unknown>)[userSymFixed]).toBe('fixed-val');
    expect(userSymCfg in rec).toBe(true);
    expect(userSymFixed in rec).toBe(true);

    expect(() => Object.keys(rec)).not.toThrow();
    expect(Object.keys(rec)).toEqual(['x-a']);
    expect({ ...rec }).toEqual({ 'x-a': 'alpha', [userSymCfg]: 'cfg-val' });
    expect(Object.getOwnPropertySymbols(rec)).toEqual([userSymCfg, userSymFixed]);
    expect(
      Object.getOwnPropertySymbols(rec).some(
        (s) => s.description === 'nr.proxyHeaders' || s.description === 'nr.proxyMat'
      )
    ).toBe(false);

    const anyRec = rec as unknown as Record<symbol, unknown>;
    const dynSym = Symbol('user-dynamic');
    anyRec[dynSym] = 'dyn-val';
    expect(anyRec[dynSym]).toBe('dyn-val');
    expect(dynSym in rec).toBe(true);
    expect(Reflect.deleteProperty(anyRec, dynSym)).toBe(true);
    expect(dynSym in rec).toBe(false);

    expect(() => Object.freeze(rec)).not.toThrow();
    expect(Object.isFrozen(rec)).toBe(true);
    expect(anyRec[userSymFixed]).toBe('fixed-val');
    expect(Object.getOwnPropertySymbols(rec)).toEqual([userSymCfg, userSymFixed]);
  });

  it('preserves proxy receiver identity in symbol/string getters and isolates __proto__ keys as safe own properties in forEach path', () => {
    const rec = headersToRecord(makeBunLikeHeaders([['x-a', 'alpha']]));
    const symGetter = Symbol('recv-getter');
    Object.defineProperty(rec, symGetter, {
      get() {
        return { selfIsProxy: this === rec, header: (this as Record<string, unknown>)['x-a'] };
      },
      enumerable: false,
      configurable: true,
    });
    expect((rec as unknown as Record<symbol, unknown>)[symGetter]).toEqual({
      selfIsProxy: true,
      header: 'alpha',
    });

    const child = Object.create(rec) as Record<symbol, unknown>;
    expect(child[symGetter]).toEqual({ selfIsProxy: false, header: 'alpha' });

    const preFrozen = headersToRecord(makeBunLikeHeaders([['x-a', 'beta']]));
    Object.defineProperty(preFrozen, symGetter, {
      get() {
        return this === preFrozen;
      },
      enumerable: false,
      configurable: true,
    });
    Object.freeze(preFrozen);
    expect((preFrozen as unknown as Record<symbol, unknown>)[symGetter]).toBe(true);

    const fakeForEachHeaders = {
      forEach(cb: (value: string, key: string) => void) {
        cb('evil', '__proto__');
        cb('bad', 'constructor');
        cb('ok', 'x-safe');
      },
    } as unknown as Headers;
    const forEachRec = headersToRecord(fakeForEachHeaders);
    expect(Object.getPrototypeOf(forEachRec)?.hasOwnProperty).toBeUndefined();
    expect(forEachRec['x-safe']).toBe('ok');
    expect(({} as Record<string, unknown>)['evil']).toBeUndefined();
  });
});
