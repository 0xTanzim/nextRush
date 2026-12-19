import { describe, expect, it } from 'vitest';
import { StageEffects, StageKind } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/shared/executor';
import { createRouter, endpoint } from '../index';
import { inspectRouter, doctorRouter } from '../ax';

describe('CompiledRouteIR single route truth and router introspection', () => {
  it('populates origin, groupPrefix, isAnyMethod across all HTTP methods, and metadata on compileRoutes()', () => {
    const router = createRouter({ captureOrigins: true });
    router.get('/health', endpoint({ summary: 'Health check', tags: ['ops'] }), (ctx) => {
      ctx.status = 200;
    });
    router.group('/v1', (v1) => {
      v1.post('/items', (ctx) => {
        ctx.status = 201;
      });
    });
    router.all('/catch-all', (ctx) => {
      ctx.status = 204;
    });

    const compiled = router.compileRoutes();

    const health = compiled.find((r) => r.pattern === '/health' && r.method === 'GET');
    expect(health).toBeDefined();
    expect(health!.origin).toBeDefined();
    expect(health!.metadata?.summary).toBe('Health check');
    expect(health!.metadata?.tags).toEqual(['ops']);
    expect(health!.groupPrefix).toBeUndefined();
    expect(health!.isAnyMethod).toBeUndefined();

    const grouped = compiled.find((r) => r.pattern === '/v1/items' && r.method === 'POST');
    expect(grouped).toBeDefined();
    expect(grouped!.groupPrefix).toBe('/v1');
    expect(grouped!.origin).toBeDefined();

    const allMethods = compiled.filter((r) => r.pattern === '/catch-all');
    expect(allMethods.length).toBeGreaterThanOrEqual(8);
    expect(allMethods.every((r) => r.isAnyMethod === true)).toBe(true);
  });

  it('isolates compileRoutes() array mutations from internal router state and removes getRoutes()', () => {
    const router = createRouter();
    router.get('/a', (ctx) => {
      ctx.status = 200;
    });

    const first = router.compileRoutes() as unknown[];
    const initialLen = first.length;
    expect(initialLen).toBe(2);
    first.pop();
    expect(first).toHaveLength(initialLen - 1);
    expect(router.compileRoutes()).toHaveLength(initialLen);
    expect('getRoutes' in router).toBe(false);
  });

  it('projects router inspection and doctor diagnostics directly from CompiledRouteIR without parallel ledgers', () => {
    const router = createRouter();
    const child = createRouter();
    child.get('/ping', (ctx) => {
      ctx.status = 200;
    });
    router.mount('/sub', child);
    router.get('/users/:id', (ctx) => {
      ctx.status = 200;
    });

    const snapshot = inspectRouter(router);
    expect(snapshot.routes.some((r) => r.path === '/sub/ping' && r.method === 'GET')).toBe(true);
    expect(snapshot.routes.some((r) => r.path === '/users/:id' && r.method === 'GET')).toBe(true);
    expect(snapshot.mounts.some((m) => m.prefix === '/sub')).toBe(true);

    const report = doctorRouter(router);
    expect(report.status).toBe('healthy');
    expect(report.checks.some((c) => c.code === 'NR_RTR_EMPTY')).toBe(false);
  });

  it('preserves StageEffects on tagged route handlers while omitting effects on untagged handlers', () => {
    const router = createRouter();
    const taggedHandler = tagStageEffects((ctx) => {
      ctx.status = 200;
    }, StageEffects.READS_BODY | StageEffects.ENFORCES_AUTHZ);
    router.post('/tagged', taggedHandler);
    router.get('/plain', (ctx) => {
      ctx.status = 200;
    });

    const compiled = router.compileRoutes();
    const taggedRoute = compiled.find((r) => r.pattern === '/tagged')!;
    const plainRoute = compiled.find((r) => r.pattern === '/plain')!;
    const taggedStage = taggedRoute.stages.find((s) => s.kind === StageKind.HANDLER)!;
    const plainStage = plainRoute.stages.find((s) => s.kind === StageKind.HANDLER)!;

    expect(taggedStage.effects).toBe(StageEffects.READS_BODY | StageEffects.ENFORCES_AUTHZ);
    expect('effects' in plainStage).toBe(false);
  });
});
