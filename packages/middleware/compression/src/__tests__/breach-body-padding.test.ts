import { gunzipSync } from 'node:zlib';
import { createApp } from '../../../../core/src/index.js';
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
      const res = await app.fetch(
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
});
