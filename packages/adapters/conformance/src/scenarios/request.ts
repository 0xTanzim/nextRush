import type { Application } from '@nextrush/core';
import { createFetchHandler } from '@nextrush/adapter-edge';
import { bodyParser } from '@nextrush/body-parser';
import { cookies } from '@nextrush/cookies';
import { acceptQuery, createRouter } from '@nextrush/router';
import { StreamAbortedError, runSSEStream } from '@nextrush/stream';
import {
  createTelemetry,
  getTraceContext,
  injectTraceHeaders,
  type SpanExportRecord,
} from '@nextrush/telemetry';
import { registerScenario } from '../scenario';
import { expect } from '@nextrush/adapter-conformance/test-primitives';
import { OUTGOING_RESPONSE, type RouteHandler } from '@nextrush/types';
import type { ConformanceDriver } from '../drivers/types';
import { json } from '../support';
import type { ConformanceSuiteOptions } from './shared';

export function defineRequestConformance(
  driver: ConformanceDriver,
  options?: ConformanceSuiteOptions
): void {
  registerScenario(driver, '#1 request line: method upper-cased; path split from query', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ method: ctx.method, path: ctx.path, url: ctx.url });
      });
    }, { method: 'get', path: '/users/5?x=1' });

    const body = json<{ method: string; path: string; url: string }>(res);
    expect(body.method).toBe('GET');
    expect(body.path).toBe('/users/5');
    expect(body.url).toContain('/users/5');
    expect(body.url).toContain('x=1');
  });

  registerScenario(driver, '#2 query parsing: repeats become arrays; proto-pollution keys rejected', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ a: ctx.query.a, b: ctx.query.b });
      });
    }, { path: '/q?a=1&b=2&b=3&__proto__=evil' });

    const body = json<{ a: string; b: string[] }>(res);
    expect(body.a).toBe('1');
    expect(body.b).toEqual(['2', '3']);
    expect((Object.prototype as Record<string, unknown>).evil).toBeUndefined();
  });

  registerScenario(driver, '#2 query parsing: malformed percent sequences survive verbatim; bare keys and + follow the shared rules', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({
          a: ctx.query.a,
          b: ctx.query.b,
          flag: ctx.query.flag,
          plus: ctx.query.plus,
          empty: ctx.query.empty,
        });
      });
    }, { path: '/?a=%E0%A4%A&b=%ZZ&flag&plus=hello+world&empty=' });

    expect(res.status).toBe(200);
    const body = json<{ a: string; b: string; flag: string; plus: string; empty: string }>(res);
    expect(body.a).toBe('%E0%A4%A');
    expect(body.b).toBe('%ZZ');
    expect(body.flag).toBe('');
    expect(body.plus).toBe('hello world');
    expect(body.empty).toBe('');
  });

  registerScenario(driver, '#2 query parsing: encoded denial keys are rejected after decoding, exactly like literal ones', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ keys: Object.keys(ctx.query).sort(), ok: ctx.query.ok });
      });
    }, { path: '/?%5f%5fproto%5f%5f=evil&__proto__=evil2&constructor=x&prototype=y&ok=1' });

    expect(res.status).toBe(200);
    const body = json<{ keys: string[]; ok: string }>(res);
    expect(body.keys).toEqual(['ok']);
    expect(body.ok).toBe('1');
    expect((Object.prototype as Record<string, unknown>).evil).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).evil2).toBeUndefined();
  });

  registerScenario(driver, '#2 query parsing: the shared length and parameter bounds answer empty/capped, never partial', {}, async () => {
    const longRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ keys: Object.keys(ctx.query).length });
      });
    }, { path: `/?a=${'x'.repeat(2100)}` });
    expect(longRes.status).toBe(200);
    expect(json<{ keys: number }>(longRes).keys).toBe(0);

    const manyPath = `/?${Array.from({ length: 300 }, (_, i) => `${String(i)}=1`).join('&')}`;
    const manyRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({
          count: Object.keys(ctx.query).length,
          first: ctx.query['0'],
          atCap: ctx.query['255'],
          pastCap: ctx.query['256'] ?? null,
          last: ctx.query['299'] ?? null,
        });
      });
    }, { path: manyPath });
    expect(manyRes.status).toBe(200);
    const many = json<{ count: number; first: string; atCap: string; pastCap: string | null; last: string | null }>(manyRes);
    expect(many.count).toBe(256);
    expect(many.first).toBe('1');
    expect(many.atCap).toBe('1');
    expect(many.pastCap).toBeNull();
    expect(many.last).toBeNull();
  });

  registerScenario(driver, '#3 route params: default empty; writable and readable across middleware', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        ctx.state.emptyCount = Object.keys(ctx.params).length;
        ctx.params = { id: '42' };
        await ctx.next();
      });
      app.use((ctx) => {
        ctx.json({ emptyCount: ctx.state.emptyCount, id: ctx.params.id });
      });
    });

    const body = json<{ emptyCount: number; id: string }>(res);
    expect(body.emptyCount).toBe(0);
    expect(body.id).toBe('42');
  });

  registerScenario(driver, '#3 route params: a case-insensitive match binds the case the client sent', {}, async () => {
    const res = await driver.dispatch((app) => {
      const router = createRouter();
      router.get('/users/:id', (ctx) => {
        ctx.json({ id: ctx.params.id, path: ctx.path });
      });
      app.use(router.routes());
    }, { path: '/Users/ABC123' });

    const body = json<{ id: string; path: string }>(res);
    // The value is data the handler acts on, so it keeps the client's casing...
    expect(body.id).toBe('ABC123');
    // ...while the route decision stays folded, and that folded string is what
    // the app sees on ctx.path.
    expect(body.path).toBe('/users/abc123');
  });

  registerScenario(driver, '#3 route params: a wildcard keeps its case and its inner slashes', {}, async () => {
    const res = await driver.dispatch((app) => {
      const router = createRouter();
      router.get('/files/*', (ctx) => {
        ctx.json({ wildcard: ctx.params['*'] });
      });
      app.use(router.routes());
    }, { path: '/files/Foo/Bar.TXT' });

    expect(json<{ wildcard: string }>(res).wildcard).toBe('Foo/Bar.TXT');
  });

  registerScenario(driver, '#3 route params: a mounted router binds the case the client sent through the mount prefix', {}, async () => {
    const res = await driver.dispatch((app) => {
      const mounted = createRouter();
      mounted.get('/Users/:name', (ctx) => {
        ctx.json({ name: ctx.params.name, path: ctx.path });
      });
      app.route('/API', mounted);
    }, { path: '/API/Users/ABC' });

    const body = json<{ name: string; path: string }>(res);
    // The mount boundary is matched case-insensitively, and the remainder the
    // mounted router then sees must still carry the client's casing — folding it
    // at the boundary would make the value unrecoverable.
    expect(body.name).toBe('ABC');
    expect(body.path).toBe('/users/abc');
  });

  registerScenario(driver, '#3 route params: percent-encoded values decode in the handler; + stays literal in a path segment', {}, async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['%41%42', 'AB'],
      ['a%20b', 'a b'],
      ['caf%C3%A9', 'café'],
      ['a%2Fb', 'a/b'],
      ['%E0%A4%A', '%E0%A4%A'],
      ['100%25', '100%'],
      ['a+b', 'a+b'],
    ];
    for (const [raw, decoded] of cases) {
      const res = await driver.dispatch((app) => {
        const router = createRouter();
        router.get('/users/:id', (ctx) => {
          ctx.json({ id: ctx.params.id });
        });
        app.use(router.routes());
      }, { path: `/users/${raw}` });

      expect(res.status, raw).toBe(200);
      expect(json<{ id: string }>(res).id, raw).toBe(decoded);
    }
  });

  registerScenario(driver, '#4 request headers: ctx.get() is case-insensitive', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ lower: ctx.get('x-custom-header'), upper: ctx.get('X-CUSTOM-HEADER') });
      });
    }, { headers: { 'X-Custom-Header': 'val' } });

    const body = json<{ lower: string; upper: string }>(res);
    expect(body.lower).toBe('val');
    expect(body.upper).toBe('val');
  });

  registerScenario(driver, '#4 request headers: duplicate fields read back as one comma-joined value via ctx.get()', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ lower: ctx.get('x-dup'), upper: ctx.get('X-DUP') });
      });
    }, { headers: { 'x-dup': ['one', 'two'] } });

    expect(res.status).toBe(200);
    const body = json<{ lower: string; upper: string }>(res);
    expect(body.lower).toBe('one, two');
    expect(body.upper).toBe('one, two');
  });

  registerScenario(driver, '#11 body reading: text and json read identically', {}, async () => {
    const textRes = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        ctx.json({ text: await ctx.bodySource.text() });
      });
    }, { method: 'POST', body: 'hello-body', headers: { 'content-type': 'text/plain' } });
    expect(json<{ text: string }>(textRes).text).toBe('hello-body');

    const jsonRes = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        ctx.json({ echo: await ctx.bodySource.json() });
      });
    }, { method: 'POST', body: JSON.stringify({ a: 1 }), headers: { 'content-type': 'application/json' } });
    expect(json<{ echo: { a: number } }>(jsonRes).echo).toEqual({ a: 1 });
  });

  registerScenario(driver, '#11 body reading: over-limit body → 413 (BodyTooLarge)', {}, async () => {
    const big = 'x'.repeat(1024 * 1024 + 16); // > DEFAULT_BODY_LIMIT (1 MB)
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        await ctx.bodySource.text();
        ctx.json({ ok: true });
      });
    }, {
      method: 'POST',
      body: big,
      headers: { 'content-length': String(big.length) },
    });
    expect(res.status).toBe(413);
    if (driver.platformEnforcedBodyLimit === true) {
      // The platform rejected the body before the handler ran: bare 413, no
      // framework envelope. Encoded so a platform/adapter change surfaces here.
      expect(res.text()).toBe('');
      return;
    }
    expect(res.header('content-type')).toBe('application/json');
    const parsed = JSON.parse(res.text()) as {
      schema: string;
      error: string;
      message: string;
      code: string;
      status: number;
      details: { limit: number; received: number };
    };
    expect(parsed.schema).toBe('nextrush.error.v1');
    expect(parsed.error).toBe('BodyTooLargeError');
    expect(parsed.code).toBe('BODY_TOO_LARGE');
    expect(parsed.status).toBe(413);
    expect(parsed.details.limit).toBe(1048576);
    // `received` is the count at the chunk that crossed the limit, so its exact
    // value is transport chunking, not contract; the contract is that it
    // crossed the limit.
    expect(parsed.details.received).toBeGreaterThan(1048576);
    expect(parsed.message.startsWith('Body too large: received ')).toBe(true);
  });

  registerScenario(driver, '#11 body reading: a body exactly at the default limit is accepted', {}, async () => {
    const exact = 'x'.repeat(1024 * 1024);
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        const text = await ctx.bodySource.text();
        ctx.json({ length: text.length });
      });
    }, {
      method: 'POST',
      body: exact,
      headers: { 'content-length': String(exact.length) },
    });
    expect(res.status).toBe(200);
    expect(json<{ length: number }>(res).length).toBe(1024 * 1024);
  });

  registerScenario(driver, '#11 body reading: re-read after stream() → 400 (BodyConsumed)', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        ctx.bodySource.stream();
        await ctx.bodySource.text();
        ctx.json({ ok: true });
      });
    }, { method: 'POST', body: 'data' });
    expect(res.status).toBe(400);
  });

  registerScenario(driver, '#16 state bag: mutable and shared across middleware', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        ctx.state.user = 'alice';
        await ctx.next();
      });
      app.use((ctx) => {
        ctx.json({ user: ctx.state.user });
      });
    });
    expect(json<{ user: string }>(res).user).toBe('alice');
  });

  registerScenario(driver, '#17 middleware order: onion (before down, after up)', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        const order: string[] = [];
        ctx.state.order = order;
        order.push('a');
        await ctx.next();
        order.push('d');
        ctx.json(order);
      });
      app.use(async (ctx) => {
        (ctx.state.order as string[]).push('b');
        await ctx.next();
        (ctx.state.order as string[]).push('c');
      });
      app.use(async (ctx) => {
        (ctx.state.order as string[]).push('h');
        await ctx.next();
      });
    });
    expect(json<string[]>(res)).toEqual(['a', 'b', 'h', 'c', 'd']);
  });

  registerScenario(driver, '#18 extension lifecycle: setup() runs before the handler', {}, async () => {
    const res = await driver.dispatch((app) => {
      let setupDone = false;
      app.extend({ name: 'probe', setup: () => { setupDone = true; } });
      app.use((ctx) => {
        ctx.json({ setupRan: setupDone });
      });
    });
    expect(json<{ setupRan: boolean }>(res).setupRan).toBe(true);
  });

  registerScenario(driver, '#20 (F-02) streaming: ctx.stream() delivers written chunks concatenated, in order', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        await ctx.stream(async (writer) => {
          await writer.write('alpha-');
          await writer.write('beta-');
          await writer.write('gamma');
        });
      });
    });
    expect(res.text()).toBe('alpha-beta-gamma');
  });

  registerScenario(driver, '#20 (F-02) SSE: ctx.sse() delivers well-formed text/event-stream events', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        await ctx.sse(async (writer) => {
          await writer.write({ event: 'greeting', data: 'hello' });
          await writer.write({ data: 'world' });
        });
      });
    });
    expect(res.header('content-type')).toContain('text/event-stream');
    const body = res.text();
    expect(body).toContain('event: greeting\ndata: hello\n\n');
    expect(body).toContain('data: world\n\n');
  });

  // Socket-required, and the target is written into the request line rather than
  // sent through `fetch`, which resolves a dot segment client-side on every
  // runtime. Two spellings, because a client that spells `..` as `%2e%2e` must not
  // get a different answer than one that spells it literally.
  //
  // The expectation comes from the driver's declared capability rather than from a
  // table kept here: a platform that hands the target over un-reshaped has to
  // reject the segment (400), and one that resolved it before the framework ran
  // answers with the resolved path. Whichever the driver declares, the observed
  // behaviour must agree — so a platform that changes under the framework fails
  // this test instead of quietly turning the rejection into a no-op.
  registerScenario(
    driver,
    '#28 request line: a dot-segment target is rejected where the platform preserves it',
    { socketRequired: true },
    async () => {
      for (const target of ['/files/../admin', '/files/%2e%2e/admin']) {
        const res = await driver.dispatch(
          (app) => {
            // A mounted router, because that is what puts the canonical-path check
            // in the chain: the rejection lives in the routing middleware, which a
            // router-less application never installs. Declaring the resolved path as
            // a route is what makes the platform's answer observable rather than a
            // 404 either way.
            const router = createRouter();
            router.get('/admin', (ctx) => {
              ctx.json({ path: ctx.path });
            });
            app.route('/', router);
          },
          { path: target, verbatimTarget: true }
        );

        if (driver.rawRequestTarget) {
          expect(res.status).toBe(400);
          continue;
        }

        // The platform resolved the segment, or the proxy in front of it did; the
        // framework never saw it, so the documented outcome is the resolved path —
        // and whatever the status, the handler must not have been handed a path
        // that still carries a dot segment.
        expect([200, 400]).toContain(res.status);
        if (res.status === 200) expect(res.text()).not.toContain('..');
      }
    }
  );

  if (driver.supportsQuery !== false) {
    registerScenario(driver, '#50 HTTP QUERY (RFC 10008): static and parametric routes with JSON body and query params', {}, async () => {
      const staticRes = await driver.dispatch(
        (app) => {
          app.use(bodyParser(options?.bodyParser));
          const router = createRouter();
          router.query('/search', async (ctx) => {
            const body = await ctx.readBody();
            ctx.json({ method: ctx.method, body });
          });
          app.route('/', router);
        },
        {
          method: 'QUERY',
          path: '/search',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filter: 'active' }),
        }
      );
      expect(staticRes.status).toBe(200);
      expect(json<{ method: string; body: unknown }>(staticRes)).toEqual({
        method: 'QUERY',
        body: { filter: 'active' },
      });

      const paramRes = await driver.dispatch(
        (app) => {
          app.use(bodyParser(options?.bodyParser));
          const router = createRouter();
          router.query('/tenants/:tenantId/search', async (ctx) => {
            const body = await ctx.readBody();
            ctx.json({
              tenantId: ctx.params.tenantId,
              page: ctx.query.page,
              body,
            });
          });
          app.route('/', router);
        },
        {
          method: 'QUERY',
          path: '/tenants/acme/search?page=2',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: 'rust' }),
        }
      );
      expect(paramRes.status).toBe(200);
      expect(json<{ tenantId: string; page: string; body: unknown }>(paramRes)).toEqual({
        tenantId: 'acme',
        page: '2',
        body: { q: 'rust' },
      });
    });

    registerScenario(driver, '#51 HTTP QUERY (RFC 10008): empty body QUERY succeeds without hanging', {}, async () => {
      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser(options?.bodyParser));
          const router = createRouter();
          router.query('/empty-search', async (ctx) => {
            const body = await ctx.readBody();
            ctx.json({ ok: true, hasBody: body !== undefined });
          });
          app.route('/', router);
        },
        {
          method: 'QUERY',
          path: '/empty-search',
          headers: { 'content-type': 'application/json' },
        }
      );
      expect(res.status).toBe(200);
      expect(json<{ ok: boolean; hasBody: boolean }>(res)).toEqual({
        ok: true,
        hasBody: false,
      });
    });

    registerScenario(driver, '#52 HTTP QUERY (RFC 10008): 303 redirect, Content-Location, ETag, and 304 Not Modified', {}, async () => {
      const configure = (app: Application) => {
        const router = createRouter();
        router.query('/redirect-search', (ctx) => {
          ctx.redirect('/results/1', 303);
        });
        router.query('/cached-search', (ctx) => {
          if (ctx.get('if-none-match') === '"q-v1"') {
            ctx.status = 304;
            return;
          }
          ctx.set('Content-Location', '/results/q-v1');
          ctx.set('ETag', '"q-v1"');
          ctx.json({ items: [1, 2] });
        });
        app.route('/', router);
      };

      const redirectRes = await driver.dispatch(configure, {
        method: 'QUERY',
        path: '/redirect-search',
      });
      expect(redirectRes.status).toBe(303);
      expect(redirectRes.header('location')).toBe('/results/1');

      const freshRes = await driver.dispatch(configure, {
        method: 'QUERY',
        path: '/cached-search',
      });
      expect(freshRes.status).toBe(200);
      expect(freshRes.header('content-location')).toBe('/results/q-v1');
      expect(freshRes.header('etag')).toBe('"q-v1"');

      const notModRes = await driver.dispatch(configure, {
        method: 'QUERY',
        path: '/cached-search',
        headers: { 'if-none-match': '"q-v1"' },
      });
      expect(notModRes.status).toBe(304);
      expect(notModRes.text()).toBe('');
    });

    registerScenario(driver, '#53 HTTP QUERY (RFC 10008): OPTIONS/405 emit Allow + Accept-Query and unsupported type returns 415', {}, async () => {
      const configure = (app: Application) => {
        app.use(bodyParser(options?.bodyParser));
        const router = createRouter();
        router.query(
          '/discover-search',
          acceptQuery(['application/json', 'application/graphql']),
          (ctx) => {
            ctx.json({ ok: true });
          }
        );
        app.use(router.allowedMethods());
        app.route('/', router);
      };

      const optRes = await driver.dispatch(configure, {
        method: 'OPTIONS',
        path: '/discover-search',
      });
      expect(optRes.status).toBe(200);
      expect(optRes.header('allow')).toContain('QUERY');
      expect(optRes.header('accept-query')).toBe('application/json, application/graphql');

      const postRes = await driver.dispatch(configure, {
        method: 'POST',
        path: '/discover-search',
      });
      expect(postRes.status).toBe(405);
      expect(postRes.header('allow')).toContain('QUERY');
      expect(postRes.header('accept-query')).toBe('application/json, application/graphql');

      const badCtRes = await driver.dispatch(configure, {
        method: 'QUERY',
        path: '/discover-search',
        headers: { 'content-type': 'text/plain' },
        body: 'plain',
      });
      expect(badCtRes.status).toBe(415);
      expect(badCtRes.header('accept-query')).toBe('application/json, application/graphql');
    });
  }
}

/** Response-side behaviors (audit F-01, spec rows #5-#10, #12). */
