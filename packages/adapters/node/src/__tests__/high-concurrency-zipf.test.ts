import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  if (activeServer) {
    await activeServer.close();
    activeServer = undefined;
  }
});

function httpGetStatus(port: number, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'GET', agent: false },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('Wave 4 stress — 2,000 concurrent connections across 500 Zipfian routes with 50ms downstream delay', () => {
  it('completes all 2,000 concurrent requests across 500 routes with zero drops', async () => {
    const router = createRouter();
    const paths: string[] = [];

    for (let i = 0; i < 350; i++) {
      const p = `/s/${i}/item`;
      paths.push(p);
      router.get(p, async (ctx) => {
        await new Promise((r) => setTimeout(r, 50));
        ctx.json({ idx: i });
      });
    }
    for (let i = 0; i < 150; i++) {
      const route = `/p/${i}/users/:id`;
      paths.push(`/p/${i}/users/42`);
      router.get(route, async (ctx) => {
        await new Promise((r) => setTimeout(r, 50));
        ctx.json({ idx: i, id: ctx.params.id });
      });
    }

    const app = createApp({ router });
    activeServer = await serve(app, { port: 0, timeout: 15_000 });
    const port = activeServer.port;

    // Zipfian cumulative distribution over 500 routes
    const cdf: number[] = [];
    let sum = 0;
    for (let r = 1; r <= paths.length; r++) {
      sum += 1 / r;
      cdf.push(sum);
    }
    let seed = 0x9e3779b9;
    const pickZipfPath = (): string => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const target = (seed / 0x100000000) * sum;
      let lo = 0;
      let hi = cdf.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cdf[mid]! < target) lo = mid + 1;
        else hi = mid;
      }
      return paths[lo]!;
    };

    const requests: Promise<number>[] = [];
    for (let i = 0; i < 2_000; i++) {
      requests.push(httpGetStatus(port, pickZipfPath()));
    }

    const statuses = await Promise.all(requests);
    expect(statuses.length).toBe(2_000);
    for (const st of statuses) {
      expect(st).toBe(200);
    }
  }, 30_000);
});
