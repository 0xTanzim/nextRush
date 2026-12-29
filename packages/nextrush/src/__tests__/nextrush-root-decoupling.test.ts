import { describe, expect, it } from 'vitest';
import * as rootApi from '../index';

describe('nextrush root decoupling into nextrush/node, nextrush/serve, and nextrush/fetch', () => {
  it('nextrush root does not export Node server helpers (createHandler, listen, serve)', () => {
    expect('createHandler' in rootApi).toBe(false);
    expect('listen' in rootApi).toBe(false);
    expect('serve' in rootApi).toBe(false);
  });

  it('nextrush/node and nextrush/serve export { createHandler, listen, serve }', async () => {
    const nodeModPath = '../node';
    const serveModPath = '../serve';
    const nodeApi = (await import(nodeModPath)) as Record<string, unknown>;
    const serveApi = (await import(serveModPath)) as Record<string, unknown>;

    expect(typeof nodeApi.createHandler).toBe('function');
    expect(typeof nodeApi.listen).toBe('function');
    expect(typeof nodeApi.serve).toBe('function');

    expect(typeof serveApi.createHandler).toBe('function');
    expect(typeof serveApi.listen).toBe('function');
    expect(typeof serveApi.serve).toBe('function');
  });

  it('nextrush/fetch exports toFetchHandler(app) and serves full Web Request -> Response', async () => {
    const fetchModPath = '../fetch';
    const fetchApi = (await import(fetchModPath)) as {
      toFetchHandler?: (app: unknown) => (req: Request) => Response | Promise<Response>;
      DEFAULT_UNIVERSAL_TIMEOUT_MS?: number;
    };

    expect(typeof fetchApi.toFetchHandler).toBe('function');
    expect(fetchApi.DEFAULT_UNIVERSAL_TIMEOUT_MS).toBe(24_000);

    const app = rootApi.createApp();
    app.get('/ping', (ctx) => ctx.json({ pong: true }));

    const handler = fetchApi.toFetchHandler!(app);
    const res = await handler(new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pong: true });
    await app.close();
  });
});
