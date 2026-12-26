import { gzipSync } from 'node:zlib';
import { createApp } from '@nextrush/core';
import { describe, expect, it, vi } from 'vitest';
import type { GcfHttpRequest, GcfHttpResponse } from '../platform-shapes';
import {
  createGcfHandler,
  createGoogleEventHandler,
  toGcfEvent,
  writeGcfResult,
} from '../google';

function mockRes(): GcfHttpResponse & { calls: string[] } {
  const calls: string[] = [];
  const res: GcfHttpResponse & { calls: string[] } = {
    calls,
    status(code: number) {
      calls.push(`status:${code}`);
      return this;
    },
    setHeader(name: string, value: string | readonly string[]) {
      calls.push(`setHeader:${name}=${Array.isArray(value) ? value.join('|') : value}`);
      return this;
    },
    send(body: string | Uint8Array) {
      calls.push(typeof body === 'string' ? `send:text:${body}` : `send:bytes:${body.length}`);
      return this;
    },
  };
  return res;
}

describe('toGcfEvent', () => {
  it('maps method, path, query, headers, and a text rawBody', () => {
    const req: GcfHttpRequest = {
      method: 'post',
      path: '/users',
      query: { a: '1' },
      headers: { 'content-type': 'text/plain' },
      rawBody: new TextEncoder().encode('hello'),
    };
    const event = toGcfEvent(req);
    expect(event).toEqual({
      method: 'post',
      path: '/users',
      query: { a: '1' },
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
      isBase64Encoded: false,
    });
  });

  it('falls back to originalUrl/url when path is absent', () => {
    const req: GcfHttpRequest = {
      method: 'GET',
      originalUrl: '/from-original',
      headers: {},
    };
    expect(toGcfEvent(req).path).toBe('/from-original');
  });

  it('base64-encodes a binary rawBody and sets isBase64Encoded', () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const req: GcfHttpRequest = {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      rawBody: bytes,
    };
    const event = toGcfEvent(req);
    expect(event.isBase64Encoded).toBe(true);
    expect(typeof event.body).toBe('string');
  });

  it('omits body for GET/HEAD even when rawBody is present', () => {
    const req: GcfHttpRequest = {
      method: 'GET',
      headers: {},
      rawBody: new TextEncoder().encode('should not appear'),
    };
    expect(toGcfEvent(req).body).toBeUndefined();
  });

  it('falls back to a string body when rawBody is absent', () => {
    const req: GcfHttpRequest = {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'plain string body',
    };
    expect(toGcfEvent(req).body).toBe('plain string body');
  });

  it('warns and omits body when rawBody is absent and body is a parsed object (not a lossy toString)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const req: GcfHttpRequest = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { a: 1 },
    };
    const event = toGcfEvent(req);
    expect(event.body).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[nextrush/serverless]'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('rawBody'));
    warn.mockRestore();
  });

  it.each(['gzip', 'br', 'deflate', 'zstd', 'gzip, br'])(
    'base64-encodes compressed application/json and text/plain rawBody when content-encoding is %j',
    (encoding) => {
      const gz = new Uint8Array(gzipSync(Buffer.from('{"ok":true,"emoji":"🚀"}', 'utf8')));
      for (const contentType of ['application/json; charset=utf-8', 'text/plain; charset=utf-8']) {
        const event = toGcfEvent({
          method: 'POST',
          path: '/compressed',
          headers: { 'content-type': contentType, 'content-encoding': encoding },
          rawBody: gz,
        });
        expect(event.isBase64Encoded).toBe(true);
        expect(Buffer.from(event.body ?? '', 'base64').equals(gz)).toBe(true);
      }
    }
  );

  it('detects mixed-case Content-Encoding and multi-value encoding arrays without corrupting bytes', () => {
    const raw = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xfe, 0xff, 0x80, 0xc0]);
    const mixedCase = toGcfEvent({
      method: 'POST',
      path: '/mixed',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      rawBody: raw,
    });
    expect(mixedCase.isBase64Encoded).toBe(true);
    expect(Buffer.from(mixedCase.body ?? '', 'base64').equals(raw)).toBe(true);

    const multiVal = toGcfEvent({
      method: 'POST',
      path: '/multi',
      headers: { 'content-type': 'application/json', 'content-encoding': ['identity', 'gzip'] },
      rawBody: raw,
    });
    expect(multiVal.isBase64Encoded).toBe(true);
    expect(Buffer.from(multiVal.body ?? '', 'base64').equals(raw)).toBe(true);
  });

  it('decodes plain UTF-8 JSON rawBody as text when content-encoding is absent or identity', () => {
    const jsonText = '{"ok":true,"emoji":"🚀"}';
    const raw = new TextEncoder().encode(jsonText);
    for (const headers of [
      { 'content-type': 'application/json' },
      { 'content-type': 'application/json', 'content-encoding': 'identity' },
    ] as Record<string, string>[]) {
      const event = toGcfEvent({ method: 'POST', path: '/plain', headers, rawBody: raw });
      expect(event.isBase64Encoded).toBe(false);
      expect(event.body).toBe(jsonText);
    }
  });

  it('preserves exact gzip bytes end-to-end through toGcfEvent + createGoogleEventHandler and createGcfHandler', async () => {
    const gz = new Uint8Array(gzipSync(Buffer.from('{"hello":"world","bin":"🚀"}', 'utf8')));
    expect(gz[0]).toBe(0x1f);
    expect(gz[1]).toBe(0x8b);

    let eventBody: Uint8Array | undefined;
    const eventApp = createApp();
    eventApp.use(async (ctx) => {
      eventBody = new Uint8Array(await ctx.bodySource.buffer());
      ctx.json({ bytes: eventBody.length });
    });
    const eventHandler = createGoogleEventHandler(eventApp);
    const eventRes = await eventHandler(
      toGcfEvent({
        method: 'POST',
        path: '/gz',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        rawBody: gz,
      })
    );
    expect(eventRes.statusCode).toBe(200);
    expect(eventBody).toBeDefined();
    expect(Buffer.from(eventBody!).equals(gz)).toBe(true);

    const dupMixedKeys = toGcfEvent({
      method: 'POST',
      path: '/gz',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'identity',
        'Content-Encoding': 'gzip',
      },
      rawBody: gz,
    });
    expect(dupMixedKeys.isBase64Encoded).toBe(true);
    expect(Buffer.from(dupMixedKeys.body ?? '', 'base64').equals(gz)).toBe(true);

    let directBody: Uint8Array | undefined;
    const directApp = createApp();
    directApp.use(async (ctx) => {
      directBody = new Uint8Array(await ctx.bodySource.buffer());
      ctx.json({ bytes: directBody.length });
    });
    const res = mockRes();
    await createGcfHandler(directApp)(
      {
        method: 'POST',
        path: '/gz',
        headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
        rawBody: gz,
      },
      res
    );
    expect(res.calls[0]).toBe('status:200');
    expect(directBody).toBeDefined();
    expect(Buffer.from(directBody!).equals(gz)).toBe(true);
  });

  it('threads validated req.socket.remoteAddress through GCF without trusting spoofed headers or req.ip', async () => {
    const SPOOFED = '203.0.113.9';
    const PEER = '198.51.100.42';
    const UPSTREAM = '192.0.2.50';

    const event = toGcfEvent({
      method: 'GET',
      path: '/ip',
      headers: {
        'x-forwarded-for': SPOOFED,
        'cf-connecting-ip': SPOOFED,
        'x-real-ip': SPOOFED,
      },
      socket: { remoteAddress: PEER },
    });
    expect(event.sourceIp).toBe(PEER);

    const resolveWith = async (proxy: false | 1 | 2, req: GcfHttpRequest) => {
      let directIp = '<unset>';
      let eventIp = '<unset>';
      const directApp = createApp({ proxy });
      directApp.use((ctx) => {
        directIp = ctx.ip;
        ctx.json({ ip: ctx.ip });
      });
      await createGcfHandler(directApp)(req, mockRes());

      const eventApp = createApp({ proxy });
      eventApp.use((ctx) => {
        eventIp = ctx.ip;
        ctx.json({ ip: ctx.ip });
      });
      await createGoogleEventHandler(eventApp)(toGcfEvent(req));
      return { directIp, eventIp };
    };

    const spoofedReq: GcfHttpRequest = {
      method: 'GET',
      path: '/ip',
      headers: {
        'x-forwarded-for': SPOOFED,
        'cf-connecting-ip': SPOOFED,
        'x-real-ip': SPOOFED,
      },
      socket: { remoteAddress: PEER },
    };
    expect(await resolveWith(false, spoofedReq)).toEqual({ directIp: PEER, eventIp: PEER });
    expect(await resolveWith(1, spoofedReq)).toEqual({ directIp: PEER, eventIp: PEER });

    const twoHopReq: GcfHttpRequest = {
      method: 'GET',
      path: '/ip',
      headers: { 'x-forwarded-for': UPSTREAM },
      socket: { remoteAddress: PEER },
    };
    expect(await resolveWith(2, twoHopReq)).toEqual({ directIp: UPSTREAM, eventIp: UPSTREAM });

    const malformedSocketReq: GcfHttpRequest = {
      method: 'GET',
      path: '/ip',
      headers: { 'x-forwarded-for': SPOOFED },
      socket: { remoteAddress: '<invalid>' },
    };
    expect(toGcfEvent(malformedSocketReq).sourceIp).toBeUndefined();
    expect(await resolveWith(1, malformedSocketReq)).toEqual({ directIp: '', eventIp: '' });

    const expressIpOnlyReq = {
      method: 'GET',
      path: '/ip',
      headers: { 'x-forwarded-for': SPOOFED },
      ip: SPOOFED,
    } as unknown as GcfHttpRequest;
    expect(toGcfEvent(expressIpOnlyReq).sourceIp).toBeUndefined();
    expect(await resolveWith(1, expressIpOnlyReq)).toEqual({ directIp: '', eventIp: '' });
  });
});

describe('writeGcfResult', () => {
  it('writes status, headers, and a text body', () => {
    const res = mockRes();
    writeGcfResult(res, {
      statusCode: 201,
      headers: { 'content-type': 'application/json' },
      body: '{"ok":true}',
      isBase64Encoded: false,
    });
    expect(res.calls).toEqual([
      'status:201',
      'setHeader:content-type=application/json',
      'send:text:{"ok":true}',
    ]);
  });

  it('decodes a base64 body to bytes before sending (binary response fidelity)', () => {
    const res = mockRes();
    const original = new Uint8Array([10, 20, 30]);
    const b64 = Buffer.from(original).toString('base64');
    writeGcfResult(res, {
      statusCode: 200,
      headers: { 'content-type': 'application/octet-stream' },
      body: b64,
      isBase64Encoded: true,
    });
    expect(res.calls).toContain(`send:bytes:${original.length}`);
  });

  it('writes multiple Set-Cookie values as one array-valued header call', () => {
    const res = mockRes();
    writeGcfResult(res, {
      statusCode: 200,
      headers: {},
      cookies: ['a=1; Path=/', 'b=2; Path=/'],
      body: '',
      isBase64Encoded: false,
    });
    expect(res.calls).toContain('setHeader:Set-Cookie=a=1; Path=/|b=2; Path=/');
  });

  it('merges set-cookie from result.headers with result.cookies without overwriting or colliding', () => {
    const res = mockRes();
    writeGcfResult(res, {
      statusCode: 200,
      headers: {
        'content-type': 'text/plain',
        'set-cookie': 'from-header=1; Path=/',
      },
      cookies: ['from-cookies=2; Path=/', 'from-header=1; Path=/'],
      body: 'ok',
      isBase64Encoded: false,
    });
    expect(res.calls).toEqual([
      'status:200',
      'setHeader:content-type=text/plain',
      'setHeader:Set-Cookie=from-header=1; Path=/|from-cookies=2; Path=/',
      'send:text:ok',
    ]);
  });

  it('handles mixed-case Set-Cookie header in result.headers without duplicate setHeader calls', () => {
    const res = mockRes();
    writeGcfResult(res, {
      statusCode: 200,
      headers: {
        'Set-Cookie': 'legacy=1; Path=/',
      },
      cookies: ['modern=2; Path=/'],
      body: 'ok',
      isBase64Encoded: false,
    });
    expect(res.calls).toEqual([
      'status:200',
      'setHeader:Set-Cookie=legacy=1; Path=/|modern=2; Path=/',
      'send:text:ok',
    ]);
  });

  it('ignores inherited enumerable properties on result.headers', () => {
    const res = mockRes();
    const headers = Object.create({ 'x-inherited': 'leaked' }) as Record<string, string>;
    headers['content-type'] = 'text/plain';
    writeGcfResult(res, {
      statusCode: 200,
      headers,
      body: 'ok',
      isBase64Encoded: false,
    });
    expect(res.calls).toEqual([
      'status:200',
      'setHeader:content-type=text/plain',
      'send:text:ok',
    ]);
  });
});
