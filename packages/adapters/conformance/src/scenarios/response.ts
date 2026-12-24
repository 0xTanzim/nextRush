import type { Application } from '@nextrush/core';
import { bodyParser } from '@nextrush/body-parser';
import { createRouter } from '@nextrush/router';
import { registerScenario } from '../scenario';
import { expect } from '@nextrush/adapter-conformance/test-primitives';
import type { RouteHandler } from '@nextrush/types';
import type { ConformanceDriver } from '../drivers/types';
import { json } from '../support';
import type { ConformanceSuiteOptions } from './shared';

export function defineResponseConformance(
  driver: ConformanceDriver,
  options?: ConformanceSuiteOptions
): void {
  registerScenario(driver, '#5/#9 (F-02): ctx.set() headers survive an implicit empty response', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('X-Custom', 'kept');
        ctx.status = 200;
      });
    });
    expect(res.status).toBe(200);
    expect(res.header('x-custom')).toBe('kept');
    expect(res.text()).toBe('');
  });

  registerScenario(driver, '#5 (F-02): ctx.set() headers survive a redirect', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('X-Trace', 't1');
        ctx.redirect('/next');
      });
    });
    expect(res.status).toBe(302);
    expect(res.header('location')).toBe('/next');
    expect(res.header('x-trace')).toBe('t1');
  });

  registerScenario(driver, '#6 Set-Cookie: an array sets multiple cookies and survives empty responses', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/']);
        ctx.status = 204;
      });
    });
    expect(res.setCookies()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  registerScenario(driver, '#6 Set-Cookie: a later array replaces the earlier one', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('Set-Cookie', ['a=1']);
        ctx.set('Set-Cookie', ['b=2']);
      });
    });
    expect(res.setCookies()).toEqual(['b=2']);
  });

  registerScenario(driver, '#7 content-type parity: json/send/html carry the shared media types (F-16)', {}, async () => {
    const jsonRes = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.json({ ok: true }); });
    });
    expect(jsonRes.header('content-type')).toBe('application/json');

    const textRes = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send('plain'); });
    });
    expect(textRes.header('content-type')).toBe('text/plain;charset=UTF-8');

    const htmlRes = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.html('<b>hi</b>'); });
    });
    expect(htmlRes.header('content-type')).toBe('text/html; charset=utf-8');
  });

  registerScenario(driver, '#8 redirect: default 302, Location set, text/plain body', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.redirect('/dest'); });
    });
    expect(res.status).toBe(302);
    expect(res.header('location')).toBe('/dest');
    expect(res.header('content-type')).toBe('text/plain;charset=UTF-8');
    expect(res.text()).toBe('Redirecting to /dest');
  });

  registerScenario(driver, '#9 empty response: status preserved, no body', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 204;
      });
    });
    expect(res.status).toBe(204);
    expect(res.text()).toBe('');
  });

  registerScenario(driver, '#10 body suppression: HEAD / 204 / 304 never carry a body', {}, async () => {
    const headRes = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.json({ hidden: true }); });
    }, { method: 'HEAD' });
    expect(headRes.text()).toBe('');

    const noContentRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 204;
        ctx.json({ hidden: true });
      });
    });
    expect(noContentRes.status).toBe(204);
    expect(noContentRes.text()).toBe('');

    const notModifiedRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 304;
        ctx.send('hidden');
      });
    });
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.text()).toBe('');
  });

  registerScenario(driver, '#10 (F-03): HEAD carries a Content-Length equal to the equivalent GET body length', {}, async () => {
    const route = (app: Application): void => {
      app.use((ctx) => {
        ctx.json({ hello: 'world', n: 42, nested: { a: [1, 2, 3] } });
      });
    };

    const getRes = await driver.dispatch(route, { method: 'GET' });
    const headRes = await driver.dispatch(route, { method: 'HEAD' });

    const expectedLength = new TextEncoder().encode(getRes.text()).length;
    expect(headRes.text()).toBe('');
    expect(headRes.header('content-length')).toBe(String(expectedLength));
  });

  registerScenario(driver, '#12 error propagation: HttpError exposes status+message; unknown → 500, no leak', {}, async () => {
    const thrown = await driver.dispatch((app) => {
      app.use((ctx) => ctx.throw(403, 'Forbidden-XYZ'));
    });
    expect(thrown.status).toBe(403);
    expect(json<{ message: string; status: number }>(thrown).message).toBe('Forbidden-XYZ');
    expect(json<{ status: number }>(thrown).status).toBe(403);

    const unknown = await driver.dispatch((app) => {
      app.use(() => {
        throw new Error('secret-leak-123');
      });
    });
    expect(unknown.status).toBe(500);
    const body = json<{ error: string; message: string }>(unknown);
    expect(body.message).toBe('Internal Server Error');
    expect(unknown.text()).not.toContain('secret-leak-123');
    // JSON has no `charset` parameter (RFC 8259 §8.1), and the bare value is what
    // Deno's static-response fast path accepts.
    expect(unknown.header('content-type')).toBe('application/json');
  });

  registerScenario(driver, '#5/#12 serialization failure: a body JSON cannot represent is answered, never left empty', {}, async () => {
    let cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const cases: readonly [label: string, body: unknown][] = [
      ['a BigInt', { id: 10n }],
      ['a circular structure', cyclic],
    ];

    for (const [label, body] of cases) {
      const res = await driver.dispatch((app) => {
        app.use((ctx) => {
          ctx.json(body);
        });
      });

      expect(res.status, label).toBe(500);
      expect(res.header('content-type'), label).toBe('application/json');
      expect(res.text(), label).not.toBe('');
    }
    cyclic = {};
  });

  registerScenario(driver, '#5/#12 serialization failure: a body that serializes to nothing is rejected, not sent as 200', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json(undefined);
      });
    });

    expect(res.status).not.toBe(200);
    expect(res.text()).not.toBe('');
  });

  registerScenario(driver, '#12 the error path answers when the error handler writes nothing', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.setErrorHandler(() => undefined);
      app.use(() => {
        throw new Error('handler boom');
      });
    });

    expect(res.status).toBe(500);
    expect(res.header('content-type')).toBe('application/json');
    expect(json<{ status: number }>(res).status).toBe(500);
    expect(res.text()).not.toBe('');
  });

  registerScenario(driver, '#12 the error path answers when the error handler itself throws', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.setErrorHandler(() => {
        throw new Error('error handler boom');
      });
      app.use(() => {
        throw new Error('handler boom');
      });
    });

    expect(res.status).toBe(500);
    expect(json<{ status: number }>(res).status).toBe(500);
  });

  registerScenario(
    driver,
    '#12 mounted route async throw restores ctx.path before setErrorHandler observes it',
    {},
    async () => {
      const res = await driver.dispatch(
        (app) => {
          const sub = createRouter();
          sub.get('/orders/:id', async (ctx) => {
            await Promise.resolve();
            throw new Error(`boom:${ctx.path}`);
          });
          app.setErrorHandler((err, ctx) => {
            ctx.json({ observedPath: ctx.path, err: err.message }, 500);
          });
          app.route('/api/v1', sub);
        },
        { path: '/api/v1/orders/99' }
      );

      expect(res.status).toBe(500);
      expect(json<{ observedPath: string; err: string }>(res)).toEqual({
        observedPath: '/api/v1/orders/99',
        err: 'boom:/orders/99',
      });
    }
  );

  registerScenario(
    driver,
    '#12 hung async setErrorHandler settles with 504 when handlerTimeout504 is enabled',
    {},
    async () => {
      let lateWriteAttempted = false;
      const res = await driver.dispatch(
        (app) => {
          app.setErrorHandler(async (_err, ctx) => {
            await new Promise<void>((resolve) => setTimeout(resolve, 120));
            lateWriteAttempted = true;
            ctx.json({ late: true }, 418);
          });
          app.use(async () => {
            await Promise.resolve();
            throw new Error('trigger hung error handler');
          });
        },
        { timeout: 25 }
      );

      if (driver.handlerTimeout504) {
        expect(res.status).toBe(504);
        expect(lateWriteAttempted).toBe(false);
      } else {
        expect(res.status).toBe(418);
      }
    }
  );

  registerScenario(driver, '#12 an error status that nothing wrote is answered with the framework body', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 503;
      });
    });

    expect(res.status).toBe(503);
    expect(res.header('content-type')).toBe('application/json');
    const body = json<{
      schema: string;
      error: string;
      code: string;
      message: string;
      status: number;
    }>(res);
    expect(body).toEqual({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service Unavailable',
      status: 503,
    });
  });

  registerScenario(driver, '#12 a success status that nothing wrote stays the documented empty response', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(() => undefined);
    });

    expect(res.status).toBe(200);
    expect(res.text()).toBe('');
  });

  registerScenario(
    driver,
    '#16 an entry point built before the application booted still routes a declared route (F-02)',
    {},
    async () => {
      const res = await driver.dispatch(
        (app) => {
          app.get('/booted', (ctx) => {
            ctx.json({ booted: true });
          });
        },
        { beforeBoot: true, path: '/booted' }
      );

      expect(res.status).toBe(200);
      expect(json<{ booted: boolean }>(res).booted).toBe(true);
    }
  );

  registerScenario(
    driver,
    '#16 an entry point built before the application booted answers 404 for an unrouted path (F-02)',
    {},
    async () => {
      const res = await driver.dispatch(
        (app) => {
          app.get('/booted', (ctx) => {
            ctx.json({ booted: true });
          });
        },
        { beforeBoot: true, path: '/definitely-unrouted' }
      );

      expect(res.status).toBe(404);
      const body = json<{
        schema: string;
        error: string;
        code: string;
        message: string;
        status: number;
      }>(res);
      expect(body).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'NOT_FOUND',
        message: 'Not Found',
        status: 404,
      });
    }
  );

  registerScenario(driver, '#12 a routed miss answers the exact framework 404 body on every adapter', {}, async () => {
    const res = await driver.dispatch((app) => {
      const router = createRouter();
      router.get('/known', (ctx) => {
        ctx.json({ ok: true });
      });
      app.use(router.routes());
    }, { path: '/missing' });

    expect(res.status).toBe(404);
    expect(res.header('content-type')).toBe('application/json');
    const body = JSON.parse(res.text()) as {
      schema: string;
      error: string;
      code: string;
      message: string;
      status: number;
    };
    expect(body).toEqual({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'NOT_FOUND',
      message: 'Not Found',
      status: 404,
    });
  });

  registerScenario(
    driver,
    '#12 (F-V07, F-V08): a malformed JSON body answers one error body on every adapter',
    {},
    async () => {
      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser(options?.bodyParser));
          app.use(async (ctx) => {
            ctx.json({ parsed: await ctx.readBody() });
          });
        },
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{ "unterminated": ',
        }
      );

      expect(res.status).toBe(400);
      expect(res.header('content-type')).toBe('application/json');
      expect(JSON.parse(res.text())).toEqual({
        schema: 'nextrush.error.v1',
        error: 'BodyParserError',
        message: 'Invalid JSON',
        code: 'INVALID_JSON',
        status: 400,
        causeChain: [{ message: expect.any(String) as unknown, relation: 'root' }],
      });
    }
  );

  registerScenario(
    driver,
    '#12 (F-V09): the rejecting policy answers 415 for an unparsed content type before the handler runs',
    {},
    async () => {
      let handlerRan = false;

      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser({ ...options?.bodyParser, onUnsupportedContentType: 'reject' }));
          app.use(async (ctx) => {
            handlerRan = true;
            ctx.json({ parsed: await ctx.readBody() });
          });
        },
        {
          method: 'POST',
          headers: { 'content-type': 'application/xml' },
          body: '<note/>',
        }
      );

      expect(res.status).toBe(415);
      expect(handlerRan).toBe(false);
      expect(json<{ code: string }>(res).code).toBe('UNSUPPORTED_CONTENT_TYPE');
    }
  );

  registerScenario(
    driver,
    "#12 the default policy leaves an unparsed content type to the handler, as it always has",
    {},
    async () => {
      const res = await driver.dispatch(
        (app) => {
          app.use(bodyParser(options?.bodyParser));
          app.use(async (ctx) => {
            ctx.json({ body: (await ctx.readBody()) ?? null });
          });
        },
        {
          method: 'POST',
          headers: { 'content-type': 'application/xml' },
          body: '<note/>',
        }
      );

      expect(res.status).toBe(200);
      expect(json<{ body: unknown }>(res).body).toBeNull();
    }
  );

  // The two response models diverge exactly here: a header written after the
  // handler responded. The expectation comes from the declared capability, not a
  // table kept here.
  registerScenario(
    driver,
    '#29 middleware: a header written after the handler responds reaches the client',
    {},
    async () => {
      const res = await driver.dispatch((app) => {
        app.use(async (ctx, next) => {
          await next();
          // The write must land and must not throw (RFC-041 §3.1.1: a discarded
          // write is reported, never thrown).
          ctx.set('X-Late-Header', 'written-after-handler');
        });
        app.use((ctx) => {
          ctx.json({ ok: true });
        });
      });

      expect(res.status).toBe(200);
      expect(json<{ ok: boolean }>(res).ok).toBe(true);
      if (driver.honorsPostHandlerHeaderWrite === false) {
        expect(res.header('x-late-header')).toBeUndefined();
      } else {
        expect(res.header('x-late-header')).toBe('written-after-handler');
      }
    }
  );

  registerScenario(driver, '#48 a numeric status applies to the response', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ id: 'u_123' }, 201);
      });
    });

    expect(res.status).toBe(201);
    expect(res.header('content-type')).toBe('application/json');
    expect(json<{ id: string }>(res).id).toBe('u_123');
  });

  registerScenario(driver, '#48 an options status applies to the response', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ id: 'u_123' }, { status: 202 });
      });
    });

    expect(res.status).toBe(202);
    expect(json<{ id: string }>(res).id).toBe('u_123');
  });

  registerScenario(driver, '#48 an explicit status beats a previously assigned status', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 200;
        ctx.json({ ok: true }, 201);
      });
    });

    expect(res.status).toBe(201);
  });

  registerScenario(driver, '#48 an omitted status keeps the carried status', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.status = 201;
        ctx.json({ ok: true });
      });
    });

    expect(res.status).toBe(201);
  });

  registerScenario(driver, '#48 every response helper accepts an explicit status', {}, async () => {
    const jsonRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ ok: true }, 201);
      });
    });
    expect(jsonRes.status).toBe(201);

    const htmlRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.html('<b>hi</b>', { status: 202 });
      });
    });
    expect(htmlRes.status).toBe(202);
    expect(htmlRes.header('content-type')).toBe('text/html; charset=utf-8');

    const sendRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.send('body', { status: 203 });
      });
    });
    expect(sendRes.status).toBe(203);
    expect(sendRes.text()).toBe('body');
  });

  registerScenario(driver, '#48 the effective status is visible to post-handler middleware', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use(async (ctx, next) => {
        await next();
        ctx.set('X-Observed-Status', String(ctx.status));
      });
      app.use((ctx) => {
        ctx.json({ ok: true }, { status: 202 });
      });
    });

    expect(res.status).toBe(202);
    expect(res.header('x-observed-status')).toBe('202');
  });

  registerScenario(driver, '#48 an invalid status is rejected before commit and the error handler answers', {}, async () => {
    const cases: readonly (number | { status: number })[] = [99, 600, 201.5];
    for (const invalid of cases) {
      const res = await driver.dispatch((app) => {
        app.use((ctx) => {
          ctx.json({ ok: true }, invalid);
        });
      });

      expect(res.status).toBe(500);
      expect(res.text()).not.toBe('');
    }
  });

  registerScenario(driver, '#48 supplied headers merge, override and accumulate', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('X-Cache', 'old');
        ctx.set('Set-Cookie', 'a=1; Path=/');
        ctx.json(
          { ok: true },
          { headers: { 'X-Cache': 'new', 'Set-Cookie': 'b=2; Path=/' } }
        );
      });
    });

    expect(res.header('x-cache')).toBe('new');
    expect(res.setCookies()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  });

  registerScenario(driver, '#48 an array header replaces the field then appends', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.set('Set-Cookie', 'a=1; Path=/');
        ctx.json(
          { ok: true },
          { headers: { 'Set-Cookie': ['b=2; Path=/', 'c=3; Path=/'] } }
        );
      });
    });

    expect(res.setCookies()).toEqual(['b=2; Path=/', 'c=3; Path=/']);
  });

  registerScenario(driver, '#48 a supplied Content-Type overrides the helper media type', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ ok: true }, { headers: { 'Content-Type': 'application/vnd.api+json' } });
      });
    });

    expect(res.header('content-type')).toBe('application/vnd.api+json');
  });

  registerScenario(driver, '#48 a supplied Content-Length is rejected before commit', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ ok: true }, { headers: { 'Content-Length': '10' } });
      });
    });

    expect(res.status).toBe(500);
  });

  registerScenario(driver, '#48 an invalid header name is rejected before commit', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ ok: true }, { headers: { 'Bad Header': 'x' } });
      });
    });

    expect(res.status).toBe(500);
  });

  registerScenario(driver, '#48 supplied headers survive a bodyless status', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ hidden: true }, { status: 204, headers: { 'Cache-Control': 'no-store' } });
      });
    });

    expect(res.status).toBe(204);
    expect(res.header('cache-control')).toBe('no-store');
    expect(res.text()).toBe('');
  });

  registerScenario(driver, '#48 204 and 304 supplied as numbers suppress the body', {}, async () => {
    const noContentRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ hidden: true }, 204);
      });
    });
    expect(noContentRes.status).toBe(204);
    expect(noContentRes.text()).toBe('');

    const notModifiedRes = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ hidden: true }, { status: 304 });
      });
    });
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.text()).toBe('');
  });

  registerScenario(driver, '#48 HEAD stays bodyless with an explicit status', {}, async () => {
    const res = await driver.dispatch(
      (app) => {
        app.use((ctx) => {
          ctx.json({ ok: true }, 201);
        });
      },
      { method: 'HEAD' }
    );

    expect(res.status).toBe(201);
    expect(res.text()).toBe('');
  });

  registerScenario(driver, '#48 a helper call after the response was committed changes nothing', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => {
        ctx.json({ ok: true });
        ctx.json({ late: true }, { status: 500 });
      });
    });

    expect(res.status).toBe(200);
    expect(json<{ ok: boolean }>(res).ok).toBe(true);
  });

  registerScenario(driver, '#49 return settlement: a returned array answers as JSON', {}, async () => {
    const rows = [{ id: 1 }, { id: 2 }];
    const res = await driver.dispatch(
      (app) => {
        const router = createRouter();
        router.get('/', (() => rows) as unknown as RouteHandler);
        app.route('/', router);
      },
      { path: '/' }
    );

    expect(res.status).toBe(200);
    expect(res.header('content-type')).toBe('application/json');
    expect(res.text()).toBe('[{"id":1},{"id":2}]');
  });

  registerScenario(driver, '#49 return settlement: a returned Response keeps status, headers and body', {}, async () => {
    // Explicit headers, not `Response.json`: runtimes spell that helper's
    // generated Content-Type differently (Bun appends `;charset=utf-8`), and the
    // scenario is about adoption copying what the Response carries.
    const made = new Response(JSON.stringify({ id: 1 }), {
      status: 201,
      headers: { 'content-type': 'application/json', 'x-made': 'yes' },
    });
    const res = await driver.dispatch(
      (app) => {
        const router = createRouter();
        router.get('/', (() => made) as unknown as RouteHandler);
        app.route('/', router);
      },
      { path: '/' }
    );

    expect(res.status).toBe(201);
    expect(res.header('content-type')).toBe('application/json');
    expect(res.header('x-made')).toBe('yes');
    expect(res.text()).toBe('{"id":1}');
  });
}

/** Runtime behaviors with encoded capability differences (rows #13-#15, #19). */
