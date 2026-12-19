import { registerScenario } from '../scenario';
import { expect } from '@nextrush/adapter-conformance/test-primitives';
import { OUTGOING_RESPONSE } from '@nextrush/types';
import type { ConformanceDriver } from '../drivers/types';
import { json } from '../support';

export function defineRuntimeConformance(driver: ConformanceDriver): void {
  registerScenario(driver, '#13 timeout: every server/edge/serverless adapter races the handler and returns 504, cancelling via ctx.signal (F-04/F-08)', {}, async () => {
    const result = await driver.timeoutResult();
    if (driver.handlerTimeout504) {
      expect(result).toEqual({ status: 504, signalFired: true });
      const live = await driver.dispatch(
        (app) => {
          app.use(async () => {
            await new Promise<void>((resolve) => setTimeout(resolve, 120));
          });
        },
        { timeout: 25 }
      );
      expect(live.status).toBe(504);
    } else {
      expect(result).toBeNull();
    }
  });

  registerScenario(driver, '#30 timeout: a response the handler already committed outlives the handler timeout', {}, async () => {
    // The 504 is reserved for a request that produced nothing: a handler that
    // answered and then ran past the timeout must still have its response
    // delivered on every adapter. Restoring the Web 504 path fails this.
    const result = await driver.committedResponseOutlivesTimeout();
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ ok: true });
  });

  registerScenario(driver, '#31 multipart: preserves multipart/form-data boundary header and raw payload bytes', {}, async () => {
    const boundary = '----NextRushBoundary9f8e';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="field"\r\n\r\nhello-multipart\r\n--${boundary}--\r\n`;
    const res = await driver.dispatch(
      (app) => {
        app.use(async (ctx) => {
          const decoded = await ctx.bodySource.text();
          ctx.json({ ct: ctx.get('content-type') ?? '', hasField: decoded.includes('hello-multipart') });
        });
      },
      {
        method: 'POST',
        path: '/upload',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        body: payload,
      }
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text())).toEqual({
      ct: `multipart/form-data; boundary=${boundary}`,
      hasField: true,
    });
  });

  registerScenario(driver, '#32 compression: preserves Accept-Encoding negotiation and Content-Encoding/Vary response headers', {}, async () => {
    const emptyGzip = new Uint8Array([
      0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03,
      0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const res = await driver.dispatch(
      (app) => {
        app.use((ctx) => {
          ctx.set('Content-Encoding', 'gzip');
          ctx.set('Vary', 'Accept-Encoding');
          ctx.set('X-Accept-Encoding', ctx.get('accept-encoding') ?? '');
          ctx.set('Content-Type', 'application/octet-stream');
          ctx.send(emptyGzip, 200);
        });
      },
      {
        method: 'GET',
        path: '/compressed',
        headers: { 'accept-encoding': 'gzip, deflate, br' },
      }
    );
    expect(res.status).toBe(200);
    expect(res.header('content-encoding')).toBe('gzip');
    expect(res.header('vary')).toContain('Accept-Encoding');
    expect(res.header('x-accept-encoding')).toBe('gzip, deflate, br');
  });

  registerScenario(
    driver,
    '#33 middleware: a body rewritten after the handler is the body the client receives',
    {},
    async () => {
      // The counterpart to #29 for the body: a response-rewriting middleware
      // (compression is the shipped one) must be able to replace the recorded
      // body after the handler ran, and the flushed response must describe the
      // replacement — never the body it replaced.
      const original = JSON.stringify({ original: 'this body must not reach the client' });
      const replacement = JSON.stringify({ rewritten: true });
      const replacementLength = new TextEncoder().encode(replacement).byteLength;

      const res = await driver.dispatch((app) => {
        app.use(async (ctx, next) => {
          await next();
          const record = ctx[OUTGOING_RESPONSE];
          expect(record).toBeDefined();
          record?.setBody(replacement);
        });
        app.use((ctx) => {
          // A stale length for the original body: the replacement must not
          // inherit it, or the client would read a truncated response.
          ctx.set('Content-Length', String(new TextEncoder().encode(original).byteLength));
          ctx.json({ original: 'this body must not reach the client' });
        });
      });

      expect(res.status).toBe(200);
      expect(res.header('content-type')).toContain('application/json');
      expect(res.text()).toBe(replacement);

      // Frames the replacement when the adapter reports a length; a Web adapter
      // that lets the platform frame the body omits it here. Either way it must
      // never be the replaced body's length.
      const declared = res.header('content-length');
      if (declared !== undefined) expect(declared).toBe(String(replacementLength));
    }
  );

  registerScenario(driver, '#15 abort: ctx.signal fires when the transport aborts mid-request', {}, async () => {
    if (driver.transportAbortFiresSignal) {
      expect(await driver.abortFiresSignal()).toBe(true);
    } else {
      // Serverless: buffered event model, no mid-request transport abort;
      // cancellation is timeout-driven (#13). Encoded difference, not a skip.
      expect(await driver.abortFiresSignal()).toBe(false);
    }
  });

  registerScenario(driver, '#19 client IP: same precedence + validation across adapters (F-11)', {}, async () => {
    const xff = '203.0.113.9';

    const trusted = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send(ctx.ip); });
    }, { proxy: 1, directIp: '10.0.0.1', headers: { 'x-forwarded-for': `${xff}, 70.41.3.18` } });
    if (driver.platformCountsAsProxyHop === true) {
      expect(trusted.text()).toBe('10.0.0.1');
      expect(trusted.text()).not.toBe(xff);

      const twoHop = await driver.dispatch((app) => {
        app.use((ctx) => { ctx.send(ctx.ip); });
      }, { proxy: 2, directIp: '10.0.0.1', headers: { 'x-forwarded-for': `${xff}, 70.41.3.18` } });
      expect(twoHop.text()).toBe('70.41.3.18');
      expect(twoHop.text()).not.toBe(xff);
    } else {
      expect(trusted.text()).toBe('70.41.3.18');
      expect(trusted.text()).not.toBe(xff);
    }

    const untrusted = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send(ctx.ip); });
    }, { proxy: false, directIp: '10.0.0.1', headers: { 'x-forwarded-for': xff } });
    expect(untrusted.text()).not.toBe(xff);

    const validated = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send(ctx.ip); });
    }, {
      proxy: 1,
      directIp: '10.0.0.1',
      headers: { 'x-forwarded-for': '<script>alert(1)</script>', 'x-real-ip': '198.51.100.2' },
    });
    expect(validated.text()).not.toBe('198.51.100.2');
  });

  registerScenario(driver, '#19 client IP: untrusted proxy headers are ignored on every adapter (HP-1 parity)', {}, async () => {
    // proxy: false → the proxy headers are never consulted; ctx.ip is the
    // platform direct address (identical policy across adapters, differing only
    // in the platform-supplied value: socket for node/deno, clientIp for bun,
    // '' for edge). The invariant asserted here is "not the proxy value".
    const res = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send(ctx.ip); });
    }, {
      proxy: false,
      directIp: '10.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '198.51.100.2', 'cf-connecting-ip': '198.51.100.7' },
    });
    expect(res.text()).not.toBe('203.0.113.9');
    expect(res.text()).not.toBe('198.51.100.2');
    expect(res.text()).not.toBe('198.51.100.7');
  });

  registerScenario(driver, '#19 client IP: Cloudflare cf-connecting-ip precedence is honored only by edge drivers without a platform peer', {}, async () => {
    const res = await driver.dispatch((app) => {
      app.use((ctx) => { ctx.send(ctx.ip); });
    }, {
      proxy: driver.platformCountsAsProxyHop === true ? 2 : 1,
      directIp: '10.0.0.1',
      headers: { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.9' },
    });
    if (driver.honorsCloudflareIp) {
      expect(res.text()).toBe('198.51.100.7');
    } else {
      expect(res.text()).toBe('203.0.113.9');
    }
  });

  registerScenario(driver, '#17 ctx.next(): tail next() is a resolved no-op (last middleware may await it, then respond)', {}, async () => {
    // HP-7: the innermost middleware's ctx.next() forwards to the composer's
    // terminal thunk, which resolves without throwing. Awaiting it and then
    // responding must succeed identically on every adapter.
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        await ctx.next();
        ctx.json({ ok: true });
      });
    });
    expect(res.status).toBe(200);
    expect(json<{ ok: boolean }>(res).ok).toBe(true);
  });

  registerScenario(driver, '#17 ctx.next(): a downstream rejection propagates to an awaiting upstream middleware', {}, async () => {
    // HP-7: ctx.next() returns the dispatch thunk's promise directly, so a
    // downstream throw surfaces as a rejection the upstream `await ctx.next()`
    // can catch — identical across adapters.
    const res = await driver.dispatch((app) => {
      app.use(async (ctx) => {
        try {
          await ctx.next();
        } catch {
          ctx.status = 418;
          ctx.json({ caught: true });
        }
      });
      app.use(() => {
        throw new Error('downstream boom');
      });
    });
    expect(res.status).toBe(418);
    expect(json<{ caught: boolean }>(res).caught).toBe(true);
  });

  // Socket-required on purpose. Response framing and connection shutdown exist
  // only on a real connection: an in-process `Response` can be read back whole
  // whatever length it claims, so asserting this against one proves nothing. A
  // driver that cannot satisfy the requirement is recorded as not satisfied at
  // real-runtime level rather than credited with a pass.
  registerScenario(
    driver,
    '#25 real listener: a request read from a socket is answered and framed',
    { socketRequired: true },
    async () => {
      const payload = { answered: true, filler: 'x'.repeat(64) };
      const res = await driver.dispatch((app) => {
        app.use((ctx) => {
          ctx.json(payload);
        });
      });

      expect(res.status).toBe(200);
      expect(res.text()).toBe(JSON.stringify(payload));
      expect(res.header('content-length')).toBe(
        String(new TextEncoder().encode(res.text()).length)
      );
    }
  );

  registerScenario(
    driver,
    '#60 stream: readable stream completes multi-chunk delivery without truncating or stalling',
    {},
    async () => {
      const res = await driver.dispatch((app) => {
        app.use(async (ctx) => {
          const encoder = new TextEncoder();
          const chunks = ['alpha-', 'beta-', 'gamma'];
          let index = 0;
          const body = new ReadableStream<Uint8Array>({
            pull(controller) {
              const next = chunks[index++];
              if (next === undefined) {
                controller.close();
              } else {
                controller.enqueue(encoder.encode(next));
              }
            },
          });
          ctx.set('content-type', 'text/plain; charset=utf-8');
          await ctx.sendStream(body);
        });
      });

      expect(res.status).toBe(200);
      expect(res.text()).toBe('alpha-beta-gamma');
    }
  );
}
