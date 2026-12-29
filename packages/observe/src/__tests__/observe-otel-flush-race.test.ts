import { appFetch } from './_test-fetch';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { observe } from '../index';

describe('observe() + @nextrush/otel cold-start flush race', () => {
  it('awaits lazy @nextrush/otel load inside TELEMETRY_FLUSH_KEY so cold-start Edge/Serverless requests do not drop spans', async () => {
    let deliveredSpans = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url === '/v1/traces') {
          const raw = Buffer.concat(chunks);
          const body = req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw;
          const payload = JSON.parse(body.toString('utf8')) as {
            resourceSpans: { scopeSpans: { spans: unknown[] }[] }[];
          };
          deliveredSpans += payload.resourceSpans[0]!.scopeSpans[0]!.spans.length;
        }
        res.statusCode = 200;
        res.end('{}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const obs = observe({
        service: 'cold-edge-race',
        sample: 1,
        endpoints: false,
        protocol: 'http/json',
        exportTo: `http://127.0.0.1:${String(port)}`,
      });
      const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
      app.get('/cold', (() => ({ ok: true })) as never);
      await app.ready();

      const res = await appFetch(app, new Request('http://localhost/cold'));
      expect(res.status).toBe(200);

      await obs.observer.flush?.();

      expect(deliveredSpans).toBeGreaterThanOrEqual(1);
      await app.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
