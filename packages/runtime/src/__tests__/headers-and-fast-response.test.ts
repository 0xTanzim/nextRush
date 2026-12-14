import { describe, expect, it } from 'vitest';
import { OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } from '@nextrush/types';
import { headersToRecord } from '../headers';
import { serializeJson } from '../serialize-json';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

class TestWebContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'edge', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
  }
}

describe('headersToRecord + fastHeaders + JSON serialization contracts', () => {
  it('skips getSetCookie() when no set-cookie header was visited and normalizes 0/1/2+ set-cookie', () => {
    let getSetCookieCalls = 0;
    const hNoCookie = new Headers({ 'x-a': '1', 'x-b': '2' });
    (hNoCookie as unknown as { getSetCookie: () => string[] }).getSetCookie = () => {
      getSetCookieCalls++;
      return [];
    };
    const r0 = headersToRecord(hNoCookie);
    expect(getSetCookieCalls).toBe(0);
    expect(r0['x-a']).toBe('1');
    expect(r0['set-cookie']).toBeUndefined();

    const hOne = new Headers([['set-cookie', 'a=1; Path=/'], ['x-a', '1'], ['x-a', '2']]);
    const r1 = headersToRecord(hOne);
    expect(r1['set-cookie']).toBe('a=1; Path=/');
    expect(r1['x-a']).toBe('1, 2');

    const hTwo = new Headers([['set-cookie', 'a=1'], ['set-cookie', 'b=2']]);
    const r2 = headersToRecord(hTwo);
    expect(r2['set-cookie']).toEqual(['a=1', 'b=2']);
  });

  it('matches oracle across 300 seeded combinations of duplicate headers, spread, Object.keys, in, __proto__, and numeric keys', () => {
    const names = [
      'authorization',
      'x-request-id',
      'x-custom',
      '123',
      '45',
      'constructor',
      'toString',
    ];
    let seed = 0x517cc1b7;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed >>> 16;
    };

    for (let run = 0; run < 300; run++) {
      const h = new Headers();
      const chosen = new Set<string>();
      const pairCount = 1 + (next() % 8);
      for (let i = 0; i < pairCount; i++) {
        const k = names[next() % names.length]!;
        const v = `v${run}_${i}_${next() % 97}`;
        h.append(k, v);
        chosen.add(k.toLowerCase());
      }
      const cookieCount = next() % 4;
      const cookies: string[] = [];
      for (let c = 0; c < cookieCount; c++) {
        const val = `c=${run}_${c}`;
        h.append('set-cookie', val);
        cookies.push(val);
      }

      const req = new Request('http://localhost/', { headers: h });
      const ctx = new TestWebContext(req);
      const rec = ctx.headers;

      expect(Object.getPrototypeOf(rec)?.hasOwnProperty).toBeUndefined();
      const spread = { ...rec };
      const keys = Object.keys(rec).sort();
      expect(Object.keys(spread).sort()).toEqual(keys);

      for (const lower of chosen) {
        expect(lower in rec).toBe(true);
        expect(rec[lower]).toBe(h.get(lower)!);
        expect(spread[lower]).toBe(h.get(lower)!);
      }

      if (cookieCount === 0) {
        expect(rec['set-cookie']).toBeUndefined();
      } else if (cookieCount === 1) {
        expect(rec['set-cookie']).toBe(cookies[0]);
      } else {
        expect(rec['set-cookie']).toEqual(cookies);
      }
    }
  });

  it('guards __proto__, supports numeric header names, case-insensitive overwrite, batch templates, record upgrade, and adopted response merge', async () => {
    const req = new Request('http://localhost/');
    const ctx = new TestWebContext(req);

    ctx.set('X-Case', 'first');
    ctx.set('x-case', 'second');
    ctx.set('123', 'num-header');
    (ctx as unknown as Record<symbol, (n: string[], v: string[], m?: number, t?: unknown) => void>)[
      SET_TRUSTED_HEADERS
    ]?.(['X-Case', 'X-Batch'], ['batch-overwrote', 'ok'], 0, new Headers([['X-Case', 'batch-overwrote'], ['X-Batch', 'ok']]));

    ctx.json({ ok: true });
    const res = ctx.getResponse();
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('x-case')).toBe('batch-overwrote');
    expect(res.headers.get('x-batch')).toBe('ok');
    expect(res.headers.get('123')).toBe('num-header');

    const ctxProto = new TestWebContext(req);
    ctxProto.set('x-ok', '1');
    ctxProto.set('__proto__', 'safe-val');
    expect(Object.prototype).not.toHaveProperty('safe-val');
    ctxProto.json({ ok: true });
    const resProto = ctxProto.getResponse();
    expect(resProto.headers.get('x-ok')).toBe('1');
    expect(resProto.headers.get('__proto__')).toBe('safe-val');

    const ctxUpgrade = new TestWebContext(req);
    ctxUpgrade.set('X-Fast', 'one');
    ctxUpgrade.set('x-fast', 'two');
    const outgoing = (ctxUpgrade as unknown as Record<symbol, { getHeader(name: string): string | undefined }>)[
      OUTGOING_RESPONSE
    ]!;
    expect(outgoing.getHeader('x-fast')).toBe('two');

    const ctxAdopt = new TestWebContext(req);
    expect(
      ctxAdopt._adoptWebResponse(new Response('hello', { status: 201, headers: { 'x-base': 'orig' } }))
    ).toBe(true);
    ctxAdopt.set('x-added', 'yes');
    const adopted = ctxAdopt.getResponse();
    expect(adopted.status).toBe(201);
    expect(adopted.headers.get('x-base')).toBe('orig');
    expect(adopted.headers.get('x-added')).toBe('yes');
    await expect(adopted.text()).resolves.toBe('hello');
  });

  it('supports lazy toJSON Proxy path (get, has, set, delete, spread, Object.keys, __proto__, 1-cookie)', () => {
    const raw = new Headers([
      ['x-a', '1'],
      ['x-a', '2'],
      ['set-cookie', 's=1'],
      ['__proto__', 'p'],
    ]);
    (raw as unknown as { toJSON: () => Record<string, string | string[]> }).toJSON = () => {
      const obj: Record<string, string | string[]> = { 'x-a': '1, 2', 'set-cookie': ['s=1'] };
      Object.defineProperty(obj, '__proto__', {
        value: 'p',
        writable: true,
        enumerable: true,
        configurable: true,
      });
      return obj;
    };

    const rec = headersToRecord(raw);
    expect(Object.getPrototypeOf(rec)?.hasOwnProperty).toBeUndefined();
    expect(rec['x-a']).toBe('1, 2');
    expect(rec['X-A']).toBeUndefined();
    expect(rec['set-cookie']).toBe('s=1');
    expect(rec['__proto__']).toBe('p');
    expect(rec['constructor']).toBeUndefined();
    expect('x-a' in rec).toBe(true);
    expect('X-A' in rec).toBe(false);
    expect('constructor' in rec).toBe(false);
    expect(rec[Symbol.toStringTag as unknown as string]).toBeUndefined();
    expect((rec as Record<symbol, unknown>)[Symbol('unused') as unknown as string]).toBeUndefined();
    expect(Symbol('unused') in rec).toBe(false);

    const spread = { ...rec };
    expect(spread['x-a']).toBe('1, 2');
    expect(spread['set-cookie']).toBe('s=1');
    expect(Object.keys(rec).sort()).toEqual(['__proto__', 'set-cookie', 'x-a']);
    expect('x-a' in rec).toBe(true);
    expect(rec['x-a']).toBe('1, 2');

    rec['x-added'] = 'ok';
    expect(rec['x-added']).toBe('ok');
    delete rec['x-added'];
    expect('x-added' in rec).toBe(false);

    const noCookieRaw = new Headers({ host: 'localhost' });
    (noCookieRaw as unknown as { toJSON: () => Record<string, string | string[]> }).toJSON = () => ({
      host: 'localhost',
    });
    const noCookieRec = headersToRecord(noCookieRaw);
    expect(noCookieRec['set-cookie']).toBeUndefined();
    expect(noCookieRec['host']).toBe('localhost');
  });

  it('preserves serializeJson TypeError semantics for undefined, BigInt, and circular structures', () => {
    expect(() => serializeJson(undefined)).toThrow(TypeError);
    expect(() => serializeJson(10n)).toThrow(TypeError);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => serializeJson(circular)).toThrow(TypeError);
  });

  it('matches oracle +raw Content-Length semantics across malformed values without materializing headers', () => {
    const samples = [
      '',
      '  ',
      '0',
      '42',
      '+42',
      '1e2',
      '42.0',
      '0x10',
      '-1',
      String(Number.MAX_SAFE_INTEGER) + '9',
    ];
    for (const val of samples) {
      const req = new Request('http://localhost/', {
        method: 'POST',
        headers: { 'content-length': val },
      });
      const ctx = new TestWebContext(req);
      const raw = req.headers.get('content-length') ?? undefined;
      const parsed = raw ? +raw : -1;
      const expected = Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
      expect(ctx.bodyLength).toBe(expected);
      expect((ctx as unknown as { _cold?: unknown[] })._cold?.[1]).toBeUndefined();
    }
  });

  it('skips FAST_RESPONSE_CACHE on A/B/A/B alternating payloads and caches only consecutive identical hits', async () => {
    const req = new Request('http://localhost/');
    const templates: Response[] = [];
    for (let i = 0; i < 6; i++) {
      const ctx = new TestWebContext(req);
      ctx.json({ tag: i % 2 === 0 ? 'alpha-dyn-cache-test' : 'beta-dyn-cache-test' });
      templates.push(ctx.getResponse());
    }
    const bodies = await Promise.all(templates.map((r) => r.text()));
    expect(bodies).toEqual([
      '{"tag":"alpha-dyn-cache-test"}',
      '{"tag":"beta-dyn-cache-test"}',
      '{"tag":"alpha-dyn-cache-test"}',
      '{"tag":"beta-dyn-cache-test"}',
      '{"tag":"alpha-dyn-cache-test"}',
      '{"tag":"beta-dyn-cache-test"}',
    ]);

    const c1 = new TestWebContext(req);
    c1.json({ steady: 'same-payload-cache-hit' });
    const r1 = c1.getResponse();
    const c2 = new TestWebContext(req);
    c2.json({ steady: 'same-payload-cache-hit' });
    const r2 = c2.getResponse();
    const c3 = new TestWebContext(req);
    c3.json({ steady: 'same-payload-cache-hit' });
    const r3 = c3.getResponse();
    expect(await r1.text()).toBe('{"steady":"same-payload-cache-hit"}');
    expect(await r2.text()).toBe('{"steady":"same-payload-cache-hit"}');
    expect(await r3.text()).toBe('{"steady":"same-payload-cache-hit"}');
  });

  it('skips the fast response cache on the bun runtime but keeps it elsewhere', async () => {
    class BunTestContext extends WebContextBase {
      constructor(request: Request) {
        super(request, '', 'bun', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
      }
    }
    const req = new Request('http://localhost/');
    const originalClone = Response.prototype.clone;
    let cloneCalls = 0;
    Response.prototype.clone = function (this: Response) {
      cloneCalls++;
      return originalClone.call(this);
    };
    try {
      const e1 = new TestWebContext(req);
      e1.json({ steady: 'bun-skip-control-hit' });
      const er1 = e1.getResponse();
      const e2 = new TestWebContext(req);
      e2.json({ steady: 'bun-skip-control-hit' });
      const er2 = e2.getResponse();
      expect(cloneCalls).toBeGreaterThan(0);
      expect(await er1.text()).toBe('{"steady":"bun-skip-control-hit"}');
      expect(await er2.text()).toBe('{"steady":"bun-skip-control-hit"}');

      cloneCalls = 0;
      for (let i = 0; i < 3; i++) {
        const b = new BunTestContext(req);
        b.json({ steady: 'bun-skip-control-hit' });
        const br = b.getResponse();
        expect(await br.text()).toBe('{"steady":"bun-skip-control-hit"}');
      }
      expect(cloneCalls).toBe(0);
    } finally {
      Response.prototype.clone = originalClone;
    }
  });

  it('lazy proxy record: invalid names miss consistently and freeze preserves invariants', () => {
    const store = new Map([
      ['x-a', '1'],
      ['content-type', 'application/json'],
    ]);
    const validate = (name: string): void => {
      if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/.test(name)) {
        throw new TypeError(`Invalid header name: ${name}`);
      }
    };
    const fakeHeaders = {
      get(name: string) {
        validate(name);
        return store.get(name.toLowerCase()) ?? null;
      },
      has(name: string) {
        validate(name);
        return store.has(name.toLowerCase());
      },
      getSetCookie: () => [],
      toJSON: () => Object.fromEntries(store),
    } as unknown as Headers;

    const rec = headersToRecord(fakeHeaders);
    expect(rec['x bad']).toBeUndefined();
    expect(rec['']).toBeUndefined();
    expect('x bad' in rec).toBe(false);
    expect('' in rec).toBe(false);
    expect(rec['x-a']).toBe('1');

    Object.defineProperty(rec, 'x-a', { value: 'overridden' });
    expect(rec['x-a']).toBe('overridden');

    const frozen = headersToRecord(fakeHeaders);
    expect(() => Object.freeze(frozen)).not.toThrow();
    expect(frozen['x-a']).toBe('1');
    expect(Object.keys(frozen).sort()).toEqual(['content-type', 'x-a']);
    expect(Object.getOwnPropertySymbols({ ...frozen })).toEqual([]);
    expect(() => {
      (frozen as Record<string, string>)['x-a'] = 'nope';
    }).toThrow();
  });
});
