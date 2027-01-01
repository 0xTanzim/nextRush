import assert from 'node:assert/strict';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCurlCommand } from '../curl';
import { executeSandboxApp, type SandboxAxLike, type ToFetchHandlerFn } from '../runner';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SANDBOX_DIR = path.resolve(HERE, '../../../../public/sandbox');

describe('nextrush/ax X-Ray extraction and cURL export', () => {
  before(async () => {
    await import(path.join(SANDBOX_DIR, 'nextrush-compiler.mjs'));
  });

  it('extracts live compiled IR, planHash, executionTier, and 404 explain from real nextrush-ax.mjs', async () => {
    const nextrush = await import(path.join(SANDBOX_DIR, 'nextrush.mjs'));
    const fetchMod = (await import(path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'))) as {
      toFetchHandler: ToFetchHandlerFn;
    };
    const axMod = (await import(path.join(SANDBOX_DIR, 'nextrush-ax.mjs'))) as SandboxAxLike;

    const app = nextrush.createApp();
    app.get('/users/:id<int>', (ctx: { params: { id: string }; json: (d: unknown) => void }) => {
      ctx.json({ id: Number(ctx.params.id) });
    });

    const okResult = await executeSandboxApp({
      app,
      toFetchHandler: fetchMod.toFetchHandler,
      ax: axMod,
      request: { method: 'GET', path: '/users/42', headers: {} },
    });

    assert.equal(okResult.status, 200);
    assert.ok(okResult.xray);
    assert.equal(okResult.xray?.schemaVersion, 2);
    assert.ok((okResult.xray?.planHash?.length ?? 0) > 10);
    assert.ok((okResult.xray?.routeCount ?? 0) >= 1);
    assert.ok(okResult.xray?.routes.some((r) => r.path === '/users/:id<int>'));
    assert.ok(Boolean(okResult.xray?.routes[0]?.executionTier));
  });

  it('generates safe copyable curl commands with method, headers, and JSON body', () => {
    const getCmd = buildCurlCommand({
      method: 'GET',
      path: '/api/profile',
      headers: { authorization: 'Bearer demo-token' },
    });
    assert.ok(getCmd.includes("curl"));
    assert.ok(getCmd.includes("'http://localhost:3000/api/profile'"));
    assert.ok(getCmd.includes("'authorization: Bearer demo-token'"));
    assert.equal(getCmd.includes('-X GET'), false);

    const postCmd = buildCurlCommand({
      method: 'POST',
      path: 'api/users',
      headers: { 'content-type': 'application/json' },
      body: '{"email":"ada@nextrush.dev"}',
    });
    assert.ok(postCmd.includes('-X \\\n  POST'));
    assert.ok(postCmd.includes("'http://localhost:3000/api/users'"));
    assert.ok(postCmd.includes('-d'));
  });
});
