import { describe, expect, it } from 'vitest';
import { createRouter } from '../../../router/src/index.js';
import { compose } from '../../../shared/src/executor/middleware.js';
import { cors } from '../../../middleware/cors/src/index.js';
import { createApp } from '../index';

const ATTACK_ORIGIN = 'https://attacker.example';

async function originOf(app: ReturnType<typeof createApp>, path: string) {
  const res = await app.fetch(new Request(`http://localhost${path}`, {
    headers: { origin: ATTACK_ORIGIN },
  }));
  return { status: res.status, acao: res.headers.get('access-control-allow-origin') };
}

describe('a router reachable from a booted app is sealed', () => {
  it('rejects middleware registered on a routes() child after ready()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();
    const before = await originOf(app, '/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);
    const after = await originOf(app, '/x');

    expect(before).toEqual({ status: 200, acao: null });
    expect(after).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on an app.route() child when the app has no root router', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.route('/api', sub);

    await app.ready();
    const before = await originOf(app, '/api/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);

    expect(before).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on a router wrapped in compose() before app.use()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(compose([sub.routes()]));

    await app.ready();
    const before = await originOf(app, '/x');

    expect(() => sub.use(async (_ctx, next) => next())).toThrow(/sealed/i);

    expect(before).toEqual({ status: 200, acao: null });
  });

  it('rejects middleware on a router mounted in a route-entry position', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    const sub = createRouter();
    sub.get('/inner', (ctx) => ctx.json({ ok: true }));
    app.get('/inner', sub.routes());

    await app.ready();
    const before = await originOf(app, '/inner');

    expect(
      () => sub.use(async (_ctx, next) => next()),
      'route-entry mounted router was never sealed, so post-boot middleware is live but unaudited'
    ).toThrow(/sealed/i);
    const after = await originOf(app, '/inner');

    expect(before).toEqual({ status: 200, acao: null });
    expect(after).toEqual({ status: 200, acao: null });
  });

  it('rejects reset() on a sealed router', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();

    expect(() => sub.reset()).toThrow(/sealed/i);
    expect(sub.isSealed).toBe(true);
  });
});

describe('secure sealing preserves legitimate lifecycle', () => {
  it('does not seal an unrelated router and it still dispatches', async () => {
    const mounted = createRouter();
    mounted.get('/x', (ctx) => ctx.json({ ok: true }));
    const unrelatedApp = createApp({ env: 'production', router: createRouter() });
    const unrelated = unrelatedApp.router;
    unrelated.get('/y', (ctx) => ctx.json({ y: true }));

    const app = createApp({ env: 'production' });
    app.use(mounted.routes());
    await app.ready();

    expect(() => unrelated.get('/z', (ctx) => ctx.json({ z: true }))).not.toThrow();
    const res = await unrelatedApp.fetch(new Request('http://localhost/y'));
    expect(res.status).toBe(200);
  });

  it('restores the documented reset() reuse contract after close()', async () => {
    const app = createApp({ env: 'production' });
    const sub = createRouter();
    sub.get('/x', (ctx) => ctx.json({ ok: true }));
    app.use(sub.routes());

    await app.ready();
    await app.close();

    expect(() => sub.reset()).not.toThrow();
    expect(sub.isSealed).toBe(false);
  });

  it('keeps the app and its router consistent after close()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await app.ready();
    await app.close();

    expect(() => app.use(async (_ctx, next) => next())).not.toThrow();
    expect(() => app.get('/y', (ctx) => ctx.json({ y: true }))).not.toThrow();
  });
});

describe('compose() must not launder security middleware past the boot audit', () => {
  it('blocks an unsafe cors mounted directly', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(cors({ origin: true, credentials: true }));
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(app.ready()).rejects.toThrow(/security-boundaries/i);
  });

  it('blocks the same unsafe cors when wrapped in compose()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(compose([cors({ origin: true, credentials: true })]));
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(
      app.ready(),
      'compose() dropped SECURITY_AUDIT, so an unsafe cors laundered through compose() booted clean'
    ).rejects.toThrow(/security-boundaries/i);
  });

  it('still boots a safe configuration through compose()', async () => {
    const app = createApp({ env: 'production', router: createRouter() });
    app.use(compose([cors({ origin: ['https://app.example'] })]));
    app.get('/x', (ctx) => ctx.json({ ok: true }));

    await expect(app.ready()).resolves.toBeDefined();
  });
});
