import { createApp } from '@nextrush/core';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;
const hasRealBun =
  typeof (globalThis as { Bun?: { serve?: unknown } }).Bun?.serve === 'function';
const originalBun = (globalThis as Record<string, unknown>).Bun;

afterEach(async () => {
  await activeServer?.close();
  activeServer = undefined;
  if (!hasRealBun) {
    (globalThis as Record<string, unknown>).Bun = originalBun;
  }
});

describe('Bun server.reload loadShedding RSS activation', () => {
  it('enforces maxRssRatio when loadShedding is enabled via reload after starting off', async () => {
    const app = createApp();
    app.use((ctx) => {
      ctx.json({ ok: true });
    });

    if (hasRealBun) {
      activeServer = await serve(app, { port: 0 });
      const baseUrl = `http://127.0.0.1:${String(activeServer.port)}`;

      const before = await fetch(`${baseUrl}/`);
      expect(before.status).toBe(200);

      activeServer.reload({
        loadShedding: {
          maxRssRatio: 0.000001,
          bypassPaths: ['/livez'],
        },
      });

      const after = await fetch(`${baseUrl}/`);
      expect(after.status).toBe(503);
      return;
    }

    let activeFetch: ((req: Request) => Response | Promise<Response>) | undefined;
    const stubServer = {
      port: 3000,
      hostname: '127.0.0.1',
      requestIP: () => ({ address: '127.0.0.1' }),
      stop: async () => {},
      reload(init: { fetch?: (req: Request) => Response | Promise<Response> }) {
        if (init.fetch) activeFetch = init.fetch;
      },
    };
    (globalThis as Record<string, unknown>).Bun = {
      serve(init: { fetch: (req: Request) => Response | Promise<Response> }) {
        activeFetch = init.fetch;
        return stubServer;
      },
    };

    activeServer = await serve(app, { port: 0 });
    const before = await activeFetch!(new Request('http://127.0.0.1:3000/'));
    expect(before.status).toBe(200);

    activeServer.reload({
      loadShedding: {
        maxRssRatio: 0.000001,
        bypassPaths: ['/livez'],
      },
    });

    const after = await activeFetch!(new Request('http://127.0.0.1:3000/'));
    expect(after.status).toBe(503);
  });
});
