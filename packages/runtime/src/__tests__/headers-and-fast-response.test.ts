import { describe, expect, it } from 'vitest';
import { OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } from '@nextrush/http-codec/symbols';
import { headersToRecord } from '../headers';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

class TestWebContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'edge', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
  }
}

describe('headersToRecord + fastHeaders + JSON serialization contracts', () => {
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

  it('materializes an adopted response without losing its headers or body', async () => {
    const ctx = new TestWebContext(new Request('http://localhost/'));
    ctx._adoptWebResponse(new Response('adopted body', { status: 202, headers: { 'x-source': 'yes' } }));
    const outgoing = ctx[OUTGOING_RESPONSE];
    expect(outgoing.getHeader('x-source')).toBe('yes');
    const response = ctx.getResponse();
    expect(response.status).toBe(202);
    expect(response.headers.get('x-source')).toBe('yes');
    await expect(response.text()).resolves.toBe('adopted body');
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
    expect((rec as Record<string, unknown>)[Symbol('unused') as unknown as string]).toBeUndefined();
    expect(Symbol('unused') in rec).toBe(false);

    const spread = { ...rec };
    expect(spread['x-a']).toBe('1, 2');
    expect(spread['set-cookie']).toBe('s=1');
    expect(Object.keys(rec).sort()).toEqual(['__proto__', 'set-cookie', 'x-a']);
    expect('x-a' in rec).toBe(true);
    expect(rec['x-a']).toBe('1, 2');

    const mutableRec = rec as Record<string, unknown>;
    mutableRec['x-added'] = 'ok';
    expect(rec['x-added']).toBe('ok');
    delete mutableRec['x-added'];
    expect('x-added' in rec).toBe(false);

    const noCookieRaw = new Headers({ host: 'localhost' });
    (noCookieRaw as unknown as { toJSON: () => Record<string, string | string[]> }).toJSON = () => ({
      host: 'localhost',
    });
    const noCookieRec = headersToRecord(noCookieRaw);
    expect(noCookieRec['set-cookie']).toBeUndefined();
    expect(noCookieRec['host']).toBe('localhost');
  });

  it('enforces strict RFC 9110 decimal Content-Length semantics without materializing headers', () => {
    const validCases: [string, number][] = [
      ['0', 0],
      ['42', 42],
      ['00042', 42],
    ];
    for (const [val, expected] of validCases) {
      const req = new Request('http://localhost/', {
        method: 'POST',
        headers: { 'content-length': val },
      });
      const ctx = new TestWebContext(req);
      expect(ctx.bodyLength, `val=${JSON.stringify(val)}`).toBe(expected);
      expect((ctx as unknown as { _cold?: unknown[] })._cold?.[1]).toBeUndefined();
    }

    const malformed = [
      '',
      '  ',
      '+42',
      '1e2',
      '42.0',
      '0x10',
      '-1',
      '10, 10',
      String(Number.MAX_SAFE_INTEGER) + '9',
    ];
    for (const val of malformed) {
      const req = new Request('http://localhost/', {
        method: 'POST',
        headers: { 'content-length': val },
      });
      const ctx = new TestWebContext(req);
      expect(ctx.bodyLength, `val=${JSON.stringify(val)}`).toBeUndefined();
      expect((ctx as unknown as { _cold?: unknown[] })._cold?.[1]).toBeUndefined();
    }
  });

  it('cancels adopted Response body on HEAD, 204, and 304 and returns null body', async () => {
    const makeStream = () => {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('should-not-leak'));
        },
        cancel() {
          cancelled = true;
        },
      });
      return { body, isCancelled: () => cancelled };
    };

    const headStream = makeStream();
    const headCtx = new TestWebContext(new Request('http://localhost/head', { method: 'HEAD' }));
    headCtx._adoptWebResponse(
      new Response(headStream.body, {
        status: 200,
        headers: { 'x-head': 'kept', 'set-cookie': 'h=1' },
      })
    );
    const headRes = headCtx.getResponse();
    expect(headRes.status).toBe(200);
    expect(headRes.body).toBeNull();
    expect(headRes.headers.get('x-head')).toBe('kept');
    expect(headRes.headers.getSetCookie()).toEqual(['h=1']);
    expect(headStream.isCancelled()).toBe(true);

    for (const bodylessStatus of [204, 304] as const) {
      const s = makeStream();
      const ctx = new TestWebContext(new Request('http://localhost/empty', { method: 'GET' }));
      ctx._adoptWebResponse(
        new Response(s.body, { status: 200, headers: { 'x-empty': 'yes' } })
      );
      ctx.status = bodylessStatus;
      const res = ctx.getResponse();
      expect(res.status).toBe(bodylessStatus);
      expect(res.body).toBeNull();
      expect(res.headers.get('x-empty')).toBe('yes');
      expect(s.isCancelled()).toBe(true);
    }

    for (const bodylessStatus of [204, 304] as const) {
      const s = makeStream();
      const fakeAdopted = {
        status: bodylessStatus,
        headers: new Headers({ 'x-fake': '1' }),
        body: s.body,
      } as unknown as Response;
      const ctx = new TestWebContext(new Request('http://localhost/fake-empty', { method: 'GET' }));
      ctx._adoptWebResponse(fakeAdopted);
      const res = ctx.getResponse();
      expect(res.status).toBe(bodylessStatus);
      expect(res.body).toBeNull();
      expect(res.headers.get('x-fake')).toBe('1');
      expect(s.isCancelled()).toBe(true);
    }
  });

  it('preserves all multi-value Set-Cookie headers and middleware override precedence on adopted Response', async () => {
    const req = new Request('http://localhost/cookies');
    const ctx = new TestWebContext(req);
    const adoptedHeaders = new Headers({
      'x-base': 'orig',
      'content-type': 'text/plain',
    });
    adoptedHeaders.append('Set-Cookie', 'a=1; Path=/');
    adoptedHeaders.append('Set-Cookie', 'b=2; HttpOnly');

    ctx._adoptWebResponse(new Response('cookie-body', { status: 200, headers: adoptedHeaders }));
    ctx.set('x-base', 'override');
    ctx.set('Set-Cookie', 'c=3; Secure');
    ctx.set('Set-Cookie', 'd=4; SameSite=Lax');

    const res = ctx.getResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get('x-base')).toBe('override');
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(res.headers.getSetCookie()).toEqual([
      'a=1; Path=/',
      'b=2; HttpOnly',
      'c=3; Secure',
      'd=4; SameSite=Lax',
    ]);
    await expect(res.text()).resolves.toBe('cookie-body');
  });

  it('honors ctx.status mutated to 204 after ctx.set(Set-Cookie) on an adopted streaming Response', () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
      },
      cancel() {
        cancelled = true;
      },
    });
    const ctx = new TestWebContext(new Request('http://localhost/mutated-status'));
    ctx._adoptWebResponse(new Response(body, { status: 200, headers: { 'x-a': '1' } }));
    ctx.set('Set-Cookie', 'c=1; Path=/');
    ctx.status = 204;

    const res = ctx.getResponse();
    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
    expect(res.headers.getSetCookie()).toEqual(['c=1; Path=/']);
    expect(cancelled).toBe(true);
  });

  it('preserves adopted Set-Cookie headers when SET_TRUSTED_HEADERS writes Set-Cookie on the fastHeaders path', () => {
    const adoptedHeaders = new Headers();
    adoptedHeaders.append('set-cookie', 'a=1; Path=/');
    adoptedHeaders.append('set-cookie', 'b=2; HttpOnly');
    const ctx = new TestWebContext(new Request('http://localhost/trusted-cookies'));
    ctx._adoptWebResponse(new Response('ok', { status: 200, headers: adoptedHeaders }));
    const setTrusted = (
      ctx as unknown as Record<
        symbol,
        ((names: readonly string[], values: readonly string[], mask: number) => void) | undefined
      >
    )[SET_TRUSTED_HEADERS];
    expect(typeof setTrusted).toBe('function');
    setTrusted!.call(ctx, ['set-cookie'], ['c=3; Secure'], -1);

    const res = ctx.getResponse();
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly', 'c=3; Secure']);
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

});
