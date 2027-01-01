import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SandboxManifest } from '../contracts';
import {
  buildSandboxRequest,
  checkBlockedImports,
  createLogCapture,
  createSandboxFetchGuard,
  executeSandboxApp,
} from '../runner';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SANDBOX_DIR = path.resolve(HERE, '../../../../public/sandbox');

describe('browser sandbox bundles', () => {
  before(async () => {
    await import(path.join(SANDBOX_DIR, 'nextrush-compiler.mjs'));
  });

  it('generates a manifest with all expected modules and zero node:/bun: imports', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(SANDBOX_DIR, 'manifest.json'), 'utf8'),
    ) as SandboxManifest;

    assert.equal(manifest.version, 1);
    assert.ok(manifest.portableSourceCount >= 30);
    const specifiers = manifest.modules.map((m) => m.specifier);
    assert.ok(specifiers.includes('nextrush'));
    assert.ok(specifiers.includes('nextrush/fetch'));
    assert.ok(specifiers.includes('@nextrush/core/compiler'));
    assert.ok(specifiers.includes('nextrush/class'));
    assert.ok(specifiers.includes('@nextrush/errors'));
    assert.ok(specifiers.includes('@nextrush/cors'));
    assert.ok(specifiers.includes('@nextrush/helmet'));
    assert.ok(specifiers.includes('@nextrush/rate-limit'));

    const leakRe = /(?:from\s+|import\s*\(|require\s*\()\s*['"](?:node:|bun:)[^'"]+['"]/;
    for (const mod of manifest.modules) {
      const code = readFileSync(path.join(SANDBOX_DIR, mod.file), 'utf8');
      assert.ok(mod.sizeBytes > 100);
      assert.equal(leakRe.test(code), false);
    }
  });

  it('executes a real functional NextRush app with middleware onion, :id<int>, and TelemetryObserver', async () => {
    const nextrush = await import(path.join(SANDBOX_DIR, 'nextrush.mjs'));
    const fetchMod = await import(path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'));
    const app = nextrush.createApp();
    const order: string[] = [];

    app.use(async (ctx: { set: (k: string, v: string) => void }, next: () => Promise<void>) => {
      order.push('mw-enter');
      await next();
      ctx.set('x-sandbox', 'ok');
      order.push('mw-exit');
    });

    app.get('/users/:id<int>', (ctx: { params: { id: string }; json: (d: unknown, s?: number) => void }) => {
      order.push('handler');
      ctx.json({ id: Number(ctx.params.id), track: 'functional' }, 200);
    });

    const result = await executeSandboxApp({
      app,
      toFetchHandler: fetchMod.toFetchHandler,
      request: {
        method: 'GET',
        path: '/users/42',
        headers: {},
      },
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.equal(result.headers['x-sandbox'], 'ok');
    assert.deepEqual(JSON.parse(result.body), { id: 42, track: 'functional' });
    assert.deepEqual(order, ['mw-enter', 'handler', 'mw-exit']);
    assert.ok(result.traceEvents.length > 0);
  });

  it('handles 401 short-circuit middleware without invoking the route handler', async () => {
    const nextrush = await import(path.join(SANDBOX_DIR, 'nextrush.mjs'));
    const fetchMod = await import(path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'));
    const app = nextrush.createApp();
    let handlerCalled = false;

    app.use(async (ctx: { get: (k: string) => string | undefined; json: (d: unknown, s?: number) => void }, next: () => Promise<void>) => {
      if (!ctx.get('authorization')) {
        ctx.json({ code: 'UNAUTHORIZED', message: 'Missing token', fix: 'Send Authorization header' }, 401);
        return;
      }
      await next();
    });

    app.get('/secret', (ctx: { json: (d: unknown) => void }) => {
      handlerCalled = true;
      ctx.json({ secret: true });
    });

    const devResult = await executeSandboxApp({
      app,
      toFetchHandler: fetchMod.toFetchHandler,
      request: { method: 'GET', path: '/secret', headers: {} },
      production: false,
    });
    assert.equal(devResult.ok, false);
    assert.equal(devResult.status, 401);
    assert.equal(handlerCalled, false);
    assert.equal(devResult.errorEnvelope?.code, 'UNAUTHORIZED');
    assert.equal(devResult.errorEnvelope?.fix, 'Send Authorization header');

    const prodResult = await executeSandboxApp({
      app,
      toFetchHandler: fetchMod.toFetchHandler,
      request: { method: 'GET', path: '/secret', headers: {} },
      production: true,
    });
    assert.equal(prodResult.errorEnvelope?.code, 'UNAUTHORIZED');
    assert.equal(prodResult.errorEnvelope?.fix, undefined);
  });

  it('executes a real class-based controller via nextrush-class.mjs without reflect-metadata', async () => {
    const nextrush = await import(path.join(SANDBOX_DIR, 'nextrush.mjs'));
    const fetchMod = await import(path.join(SANDBOX_DIR, 'nextrush-fetch.mjs'));
    const cls = await import(path.join(SANDBOX_DIR, 'nextrush-class.mjs'));

    class GreetingService {
      greet(name: string) {
        return `hello ${name}`;
      }
    }
    cls.Injectable()(GreetingService);

    class GreetingController {
      static readonly inject = [GreetingService] as const;
      constructor(private readonly service: GreetingService) {}
      show(name: string) {
        return { message: this.service.greet(name), track: 'class' };
      }
    }
    cls.Controller('/greet')(GreetingController);
    cls.Param('name')(GreetingController.prototype, 'show', 0);
    cls.Get('/:name')(
      GreetingController.prototype,
      'show',
      Object.getOwnPropertyDescriptor(GreetingController.prototype, 'show')!,
    );

    const app = nextrush.createApp();
    cls.registerControllers(app, [GreetingController], { providers: [GreetingService] });

    const result = await executeSandboxApp({
      app,
      toFetchHandler: fetchMod.toFetchHandler,
      request: { method: 'GET', path: '/greet/ada', headers: {} },
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { message: 'hello ada', track: 'class' });
  });

  it('blocks disallowed node:, bun:, and Node-only adapter imports with actionable fixes', () => {
    const sample = `
      import fs from 'node:fs';
      import { Database } from 'bun:sqlite';
      import { serve } from '@nextrush/adapter-node';
      import { DiskStorage } from '@nextrush/form-data/disk';
    `;
    const violations = checkBlockedImports(sample);
    const specs = violations.map((v) => v.specifier);
    assert.ok(specs.includes('node:fs'));
    assert.ok(specs.includes('bun:sqlite'));
    assert.ok(specs.includes('@nextrush/adapter-node'));
    assert.ok(specs.includes('@nextrush/form-data/disk'));
    for (const v of violations) {
      assert.ok(v.fix.length > 10);
    }
  });

  it('blocks outbound fetch inside the isolated sandbox worker', async () => {
    const guardedFetch = createSandboxFetchGuard();
    await assert.rejects(() => guardedFetch('https://example.com/secret'), /SANDBOX_NETWORK_BLOCKED/);
  });

  it('constructs safe Request objects without attaching body to GET/HEAD and caps logs', () => {
    const getReq = buildSandboxRequest({ method: 'GET', path: 'health', headers: {}, body: '{"ignored":true}' });
    assert.equal(getReq.url, 'https://playground.nextrush.local/health');
    assert.equal(getReq.body, null);

    const postReq = buildSandboxRequest({ method: 'POST', path: '/items', headers: {}, body: '{"name":"a"}' });
    assert.equal(postReq.headers.get('content-type'), 'application/json');

    const cap = createLogCapture();
    for (let i = 0; i < 150; i += 1) cap.push('log', ['entry', i]);
    assert.equal(cap.logs.length, 100);
  });
});
