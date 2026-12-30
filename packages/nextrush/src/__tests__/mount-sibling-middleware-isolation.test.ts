import { StageEffects, StageKind, tagSecurityCapabilities, tagStage, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { toFetchHandler } from '../fetch';
import { createApp, createRouter } from '../index';

function makeAuthGuard(): { readonly mw: Middleware; readonly count: () => number } {
  let calls = 0;
  const raw: Middleware = (ctx, next) => {
    calls += 1;
    if (ctx.get('authorization') !== 'Bearer valid') {
      ctx.status = 401;
      ctx.json({ error: 'unauthorized' });
      return;
    }
    return next();
  };
  const mw = tagSecurityCapabilities(
    tagStageEffects(tagStage(raw, StageKind.GUARD), StageEffects.ENFORCES_AUTHN),
    ['authn']
  );
  return {
    mw,
    count: () => calls,
  };
}

describe('sibling mount middleware isolation for root child mounts', () => {
  it('isolates protectedApi.use(auth) from /api/health across api.mount("/", protectedApi)', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const api = createRouter();
    const health = createRouter();
    const protectedApi = createRouter();

    health.get('/', (ctx) => ctx.json({ ok: true }));
    protectedApi.use(auth.mw);
    protectedApi.get('/students', (ctx) => ctx.json({ students: [] }));

    api.mount('/health', health);
    api.mount('/', protectedApi);
    app.route('/api', api);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(auth.count()).toBe(1);

    const rStudentsAuth = await fetch(
      new Request('http://localhost/api/students', {
        headers: { authorization: 'Bearer valid' },
      })
    );
    expect(rStudentsAuth.status).toBe(200);
    expect(auth.count()).toBe(2);
  });

  it('isolates protectedApi.use(auth) from direct parent route api.get("/health")', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const api = createRouter();
    const protectedApi = createRouter();

    api.get('/health', (ctx) => ctx.json({ ok: true }));
    protectedApi.use(auth.mw);
    protectedApi.get('/students', (ctx) => ctx.json({ students: [] }));

    api.mount('/', protectedApi);
    app.route('/api', api);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(auth.count()).toBe(1);

    const rStudentsAuth = await fetch(
      new Request('http://localhost/api/students', {
        headers: { authorization: 'Bearer valid' },
      })
    );
    expect(rStudentsAuth.status).toBe(200);
    expect(auth.count()).toBe(2);
  });

  it('isolates siblings when api.mount("/", protectedApi) is registered BEFORE api.mount("/health", health)', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const api = createRouter();
    const health = createRouter();
    const protectedApi = createRouter();

    health.get('/', (ctx) => ctx.json({ ok: true }));
    protectedApi.use(auth.mw);
    protectedApi.get('/students', (ctx) => ctx.json({ students: [] }));

    api.mount('/', protectedApi);
    api.mount('/health', health);
    app.route('/api', api);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(auth.count()).toBe(1);
  });

  it('isolates nested protectedApi.mount("/students", students) from sibling /health', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const api = createRouter();
    const health = createRouter();
    const protectedApi = createRouter();
    const students = createRouter();

    health.get('/', (ctx) => ctx.json({ ok: true }));
    students.get('/', (ctx) => ctx.json({ list: ['a'] }));
    protectedApi.use(auth.mw);
    protectedApi.mount('/students', students);

    api.mount('/health', health);
    api.mount('/', protectedApi);
    app.route('/api', api);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(auth.count()).toBe(1);

    const rStudentsAuth = await fetch(
      new Request('http://localhost/api/students', {
        headers: { authorization: 'Bearer valid' },
      })
    );
    expect(rStudentsAuth.status).toBe(200);
    expect(auth.count()).toBe(2);
  });

  it('isolates direct app.route("/api/health", health) from app.route("/api", protectedApi)', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const health = createRouter();
    const protectedApi = createRouter();

    health.get('/', (ctx) => ctx.json({ ok: true }));
    protectedApi.use(auth.mw);
    protectedApi.get('/students', (ctx) => ctx.json({ students: [] }));

    app.route('/api/health', health);
    app.route('/api', protectedApi);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(auth.count()).toBe(1);

    const rStudentsAuth = await fetch(
      new Request('http://localhost/api/students', {
        headers: { authorization: 'Bearer valid' },
      })
    );
    expect(rStudentsAuth.status).toBe(200);
    expect(auth.count()).toBe(2);
  });

  it('isolates router.group() middleware and inherits parent api.use() across both siblings', async () => {
    const auth = makeAuthGuard();
    const app = createApp();
    const api = createRouter();
    const health = createRouter();
    const protectedApi = createRouter();

    let parentCalls = 0;
    const parentTag: Middleware = (ctx, next) => {
      parentCalls += 1;
      ctx.set('x-parent-tag', 'applied');
      return next();
    };

    api.use(parentTag);
    health.get('/', (ctx) => ctx.json({ ok: true }));
    protectedApi.group('/v1', [auth.mw], (v1) => {
      v1.get('/students', (ctx) => ctx.json({ students: [] }));
    });
    api.mount('/health', health);
    api.mount('/', protectedApi);
    app.route('/api', api);

    const fetch = toFetchHandler(app);
    const rHealth = await fetch(new Request('http://localhost/api/health'));
    expect(rHealth.status).toBe(200);
    expect(rHealth.headers.get('x-parent-tag')).toBe('applied');
    expect(parentCalls).toBe(1);
    expect(auth.count()).toBe(0);

    const rStudentsAnon = await fetch(new Request('http://localhost/api/v1/students'));
    expect(rStudentsAnon.status).toBe(401);
    expect(rStudentsAnon.headers.get('x-parent-tag')).toBe('applied');
    expect(parentCalls).toBe(2);
    expect(auth.count()).toBe(1);
  });
});
