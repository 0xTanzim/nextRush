import { gunzipSync } from 'node:zlib';
import { createApp } from '@nextrush/core';
import { testRequest } from '@nextrush/testing';
import { describe, expect, it } from 'vitest';
import { compression } from '../index';

describe('compression breachMitigation compressed body length randomization (NR-RT-020)', () => {
  it('varies compressed gzip Content-Length across identical bodies while decompressing identically', async () => {
    const app = createApp();
    app.use(compression({ threshold: 0, breachMitigation: true }));
    const payload = { secret: 'CSRF-TOKEN-ABC123', reflected: 'aaa' };
    app.use((ctx) => {
      ctx.json(payload);
    });

    const lengths = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const res = await testRequest(app,
        new Request('http://localhost/secret', {
          headers: { 'accept-encoding': 'gzip' },
        })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-encoding')).toBe('gzip');
      const compressed = new Uint8Array(await res.arrayBuffer());
      lengths.add(compressed.length);
      expect(Number(res.headers.get('content-length'))).toBe(compressed.length);
      expect(JSON.parse(gunzipSync(compressed).toString('utf8'))).toEqual(payload);
    }

    expect(lengths.size).toBeGreaterThan(1);
  });

  it('never negotiates unpadded brotli or deflate when breachMitigation is enabled (RT-HTTP-2)', async () => {
    const app = createApp();
    app.use(compression({ threshold: 0, breachMitigation: true }));
    const payload = { secret: 'CSRF-TOKEN-ABC123', reflected: 'bbb' };
    app.use((ctx) => {
      ctx.json(payload);
    });

    const lengths = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const res = await testRequest(app,
        new Request('http://localhost/secret', {
          headers: { 'accept-encoding': 'gzip, deflate, br' },
        })
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-encoding')).toBe('gzip');
      const compressed = new Uint8Array(await res.arrayBuffer());
      lengths.add(compressed.length);
      expect(JSON.parse(gunzipSync(compressed).toString('utf8'))).toEqual(payload);
    }
    expect(lengths.size).toBeGreaterThan(1);

    const brOnly = await testRequest(app,
      new Request('http://localhost/secret', {
        headers: { 'accept-encoding': 'br' },
      })
    );
    expect(brOnly.status).toBe(200);
    expect(brOnly.headers.get('content-encoding')).toBeNull();
    expect(await brOnly.json()).toEqual(payload);
  });
});
