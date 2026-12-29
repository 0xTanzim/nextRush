import { appFetch } from '../_test-fetch';
import { Service, type OnRequestEnd } from '@nextrush/di';
import { CLASS_OBSERVED_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry, observe, type SpanExportRecord } from '@nextrush/observe';
import {
  Body,
  Catch,
  Controller,
  Get,
  GuardForbiddenError,
  Header,
  Param,
  Post,
  Query,
  Span,
  UseFilter,
  UseGuard,
  UseMiddleware,
  Validate,
  registerControllers,
  type ExceptionFilter,
  type GuardFn,
  type MiddlewareFn,
  type RouteContext,
  type StandardSchemaV1,
} from '@nextrush/class';

class SpecificError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'SpecificError';
  }
}

const nameSchema: StandardSchemaV1<{ name: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(v) {
      if (typeof v === 'object' && v !== null && typeof (v as { name?: unknown }).name === 'string') {
        return { value: v as { name: string } };
      }
      return { issues: [{ message: 'name required' }] };
    },
  },
};

describe('@nextrush/class IR alignment, zero-indirection, and telemetry parity', () => {
  it('avoids box.handler indirection when telemetry is absent, preserves syncDispatchSafe, and lowers slot-free guards/validators to StageIR', async () => {
    @Controller('/ir')
    class IrController {
      @Get('/plain')
      plain(): { ok: boolean } {
        return { ok: true };
      }

      @Get('/guarded')
      @UseGuard((ctx) => ctx.get('x-allow') === '1')
      @Validate({ query: nameSchema })
      guarded(@Query('name') name: string): { name: string } {
        return { name };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [IrController]);
    await app.ready();

    const compiled = app.compile();
    expect(compiled.syncDispatchSafe).toBe(true);

    const plainRoute = compiled.ir.routes.find((r) => r.method === 'GET' && r.pattern === '/ir/plain');
    expect(plainRoute).toBeDefined();
    expect((plainRoute!.handler as unknown as Record<symbol, unknown>)[CLASS_OBSERVED_KEY]).toBeUndefined();

    const guardedRoute = compiled.ir.routes.find((r) => r.method === 'GET' && r.pattern === '/ir/guarded');
    expect(guardedRoute).toBeDefined();
    expect(guardedRoute!.stages.some((s) => s.kind === StageKind.GUARD)).toBe(true);
    const validateStage = guardedRoute!.stages.find((s) => s.kind === StageKind.VALIDATE);
    expect(validateStage).toBeDefined();
    expect(((validateStage?.effects ?? 0) & StageEffects.VALIDATES_INPUT) !== 0).toBe(true);
    expect(guardedRoute!.stages[guardedRoute!.stages.length - 1]?.kind).toBe(StageKind.HANDLER);

    expect((await appFetch(app, new Request('http://localhost/ir/plain'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/ir/guarded'))).status).toBe(403);
    expect(
      (await appFetch(app, new Request('http://localhost/ir/guarded', { headers: { 'x-allow': '1' } }))).status
    ).toBe(400);
    expect(
      (
        await appFetch(app, 
          new Request('http://localhost/ir/guarded?name=alice', { headers: { 'x-allow': '1' } })
        )
      ).status
    ).toBe(200);

    await app.close();
  });

  it('preserves tagged guard effects on filtered mutation handlers while filters catch guard errors', async () => {
    @Catch()
    class CatchAllFilter implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext): unknown {
        return ctx.json({ caught: true }, 409);
      }
    }

    const authGuard = {
      canActivate(): boolean {
        throw new Error('guard failed');
      },
    };
    tagStageEffects(authGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

    @Controller('/ir-security')
    class GuardedMutationController {
      @Post('/write')
      @UseGuard(authGuard)
      @UseFilter(CatchAllFilter)
      write(): { ok: boolean } {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [GuardedMutationController]);
    await app.ready();

    const compiled = app.compile();
    const route = compiled.ir.routes.find(
      (candidate) => candidate.method === 'POST' && candidate.pattern === '/ir-security/write',
    );
    expect(route).toBeDefined();
    expect(route!.stages.map((stage) => stage.kind)).toEqual([StageKind.HANDLER]);
    expect(route!.stages[0]!.effects).toBe(StageEffects.ENFORCES_AUTHN);

    const response = await appFetch(app, new Request('http://localhost/ir-security/write', { method: 'POST' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ caught: true });
    await app.close();
  });

  it('guarantees byte-identical HTTP status & body between unobserved and observed modes across guard filters, @Catch precedence, and validation + middleware (property)', async () => {
    @Catch()
    class CatchAllFilter implements ExceptionFilter {
      catch(_err: unknown, _ctx: RouteContext): { caughtBy: string } {
        return { caughtBy: 'catch-all' };
      }
    }

    @Catch(SpecificError)
    class SpecificFilter implements ExceptionFilter {
      catch(err: unknown, _ctx: RouteContext): { caughtBy: string; msg: string } {
        return { caughtBy: 'specific', msg: err instanceof Error ? err.message : '' };
      }
    }

    @Catch(GuardForbiddenError)
    class ForbiddenFilter implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext): unknown {
        return ctx.json({ customForbidden: true }, 418);
      }
    }

    const noopMw: Middleware = async (_ctx, next) => next();

    const scenarios = ['guard-filter', 'catch-order', 'validate-mw', 'unsampled'] as const;
    for (const scenario of scenarios) {
      let disposePlain = 0;
      let disposeObs = 0;

      function makeCtrl(onDispose: () => void) {
        @Service({ scope: 'request' })
        class ReqResource implements OnRequestEnd {
          onRequestEnd(): void {
            onDispose();
          }
        }

        @Controller('/parity')
        class ParityCtrl {
          readonly _res: ReqResource;
          constructor(_res: ReqResource) {
            this._res = _res;
          }
          static readonly inject = [ReqResource] as const;

          @Get('/guard-filter')
          @UseGuard(() => false)
          @UseFilter(ForbiddenFilter)
          guardFilter(): { ok: boolean } {
            return { ok: true };
          }

          @Get('/catch-order')
          @UseFilter(CatchAllFilter, SpecificFilter)
          catchOrder(): never {
            throw new SpecificError('boom');
          }

          @Get('/validate-mw')
          @UseMiddleware(noopMw as unknown as MiddlewareFn)
          @Validate({ query: nameSchema })
          validateMw(@Query('name') name: string): { name: string } {
            return { name };
          }

          @Get('/unsampled')
          unsampled(): { ok: boolean } {
            return { ok: true };
          }
        }

        return { ParityCtrl, ReqResource };
      }

      const aSpec = makeCtrl(() => {
        disposePlain++;
      });
      const appPlain = createApp({ router: createRouter() });
      registerControllers(appPlain, [aSpec.ParityCtrl], { providers: [aSpec.ReqResource] });
      await appPlain.ready();

      const bSpec = makeCtrl(() => {
        disposeObs++;
      });
      const tel = createTelemetry({
        serviceName: 'parity-prop',
        sampling: { ratio: scenario === 'unsampled' ? 0 : 1 },
      });
      const appObs = createApp({ router: createRouter() });
      appObs.use(tel.middleware());
      registerControllers(appObs, [bSpec.ParityCtrl], { providers: [bSpec.ReqResource] });
      await appObs.ready();

      const url = `http://localhost/parity/${scenario}`;
      const resPlain = await appFetch(appPlain, new Request(url));
      const resObs = await appFetch(appObs, new Request(url));
      const plainText = await resPlain.text();
      const obsText = await resObs.text();

      if (scenario === 'guard-filter') {
        expect(resPlain.status, `plain body: ${plainText}`).toBe(418);
      }
      expect(resObs.status, `obs body: ${obsText}`).toBe(resPlain.status);
      expect(obsText).toBe(plainText);
      expect(disposeObs).toBe(disposePlain);

      await Promise.all([appPlain.close(), appObs.close()]);
    }
  });

  it('traces request-scoped service methods when observe().middleware() is attached AFTER registerControllers()', async () => {
    const spans: SpanExportRecord[] = [];
    const obs = observe({
      service: 'late-req-service',
      sinks: [{ onSpan: (s) => spans.push(s) }],
      endpoints: false,
    });

    @Service({ scope: 'request' })
    class LateReqService {
      @Span('late.reqWork')
      compute(): string {
        return 'computed';
      }
    }

    @Controller('/late-req')
    class LateReqController {
      static readonly inject = [LateReqService] as const;
      private readonly svc: LateReqService;
      constructor(svc: LateReqService) {
        this.svc = svc;
      }

      @Get('/')
      run(): { out: string } {
        return { out: this.svc.compute() };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [LateReqController], { providers: [LateReqService] });
    app.use(obs.middleware());
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/late-req'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ out: 'computed' });
    expect(spans.some((s) => s.name === 'late.reqWork')).toBe(true);

    await app.close();
  });

  it('honors late observe({ traceServices: { exclude } }) on request-scoped services', async () => {
    const spans: SpanExportRecord[] = [];

    @Service({ scope: 'request' })
    class ExcludedReqService {
      @Span('late.excludedWork')
      run(): string {
        return 'excluded';
      }
    }

    @Service({ scope: 'request' })
    class IncludedReqService {
      @Span('late.includedWork')
      run(): string {
        return 'included';
      }
    }

    @Controller('/late-filter')
    class LateFilterController {
      static readonly inject = [ExcludedReqService, IncludedReqService] as const;
      private readonly ex: ExcludedReqService;
      private readonly inc: IncludedReqService;
      constructor(ex: ExcludedReqService, inc: IncludedReqService) {
        this.ex = ex;
        this.inc = inc;
      }

      @Get('/')
      handle(): { ex: string; inc: string } {
        return { ex: this.ex.run(), inc: this.inc.run() };
      }
    }

    const obs = observe({
      service: 'late-filter-svc',
      sinks: [{ onSpan: (s) => spans.push(s) }],
      traceServices: { exclude: [ExcludedReqService] },
      endpoints: false,
    });

    const app = createApp({ router: createRouter() });
    registerControllers(app, [LateFilterController], {
      providers: [ExcludedReqService, IncludedReqService],
    });
    app.use(obs.middleware());
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/late-filter'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ex: 'excluded', inc: 'included' });
    expect(spans.some((s) => s.name === 'late.includedWork')).toBe(true);
    expect(spans.some((s) => s.name === 'late.excludedWork')).toBe(false);

    await app.close();
  });

  it('guards 2-param and 3-param controller fast paths against prototype-chain and non-own body keys', async () => {
    @Controller('/proto-guards')
    class ProtoGuardController {
      @Post('/two/:constructor')
      two(@Param('constructor') ctorParam: unknown, @Body() body: unknown): { ctorType: string; body: unknown } {
        return { ctorType: typeof ctorParam, body };
      }

      @Post('/three/:constructor')
      three(
        @Param('constructor') ctorParam: unknown,
        @Body('map') mapField: unknown,
        @Header('constructor') hdr: unknown,
      ): { ctorType: string; mapType: string; hdrType: string } {
        return { ctorType: typeof ctorParam, mapType: typeof mapField, hdrType: typeof hdr };
      }
    }

    const mounted: Record<string, (ctx: RouteContext) => unknown> = {};
    const mockApp = {
      post(path: string, h: (ctx: RouteContext) => unknown) {
        mounted[path] = h;
        return mockApp;
      },
    };
    registerControllers(mockApp as never, [ProtoGuardController]);

    const makeMockCtx = (overrides: Partial<RouteContext>): RouteContext => {
      let jsonOut: unknown;
      return {
        method: 'POST',
        path: '/proto-guards/two/val',
        params: { ok: '1' },
        query: {},
        headers: { 'x-h': 'hdr' },
        state: {},
        status: 200,
        responded: false,
        set() {},
        send(d) {
          jsonOut = d;
          return d;
        },
        json(d) {
          jsonOut = d;
          return jsonOut;
        },
        ...overrides,
      };
    };

    const r2Sync = await mounted['/proto-guards/two/:constructor']!(
      makeMockCtx({ body: { x: 1 } }),
    );
    expect(r2Sync).toEqual({ ctorType: 'undefined', body: { x: 1 } });

    const r2Async = await mounted['/proto-guards/two/:constructor']!(
      makeMockCtx({ readBody: async () => ({ x: 2 }) }),
    );
    expect(r2Async).toEqual({ ctorType: 'undefined', body: { x: 2 } });

    const r3Sync = await mounted['/proto-guards/three/:constructor']!(
      makeMockCtx({ body: ['item'] }),
    );
    expect(r3Sync).toEqual({ ctorType: 'undefined', mapType: 'undefined', hdrType: 'undefined' });

    const r3Async = await mounted['/proto-guards/three/:constructor']!(
      makeMockCtx({ readBody: async () => ['item'] }),
    );
    expect(r3Async).toEqual({ ctorType: 'undefined', mapType: 'undefined', hdrType: 'undefined' });
  });

  it('preserves fused StageEffects in class observePass when telemetry is attached', async () => {
    const harden = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.HARDENS_HTTP);
    const limiter = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.RATE_LIMITS);

    @Controller('/tagged-class')
    @UseMiddleware(harden as unknown as MiddlewareFn, limiter as unknown as MiddlewareFn)
    class TaggedController {
      @Get('/items')
      list() {
        return { items: [] };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [TaggedController]);
    const obs = observe({ service: 'class-effects-test', endpoints: false });
    app.use(obs.middleware());

    await app.ready();
    const compiled = app.compile();
    const route = compiled.ir.routes.find((r) => r.pattern === '/tagged-class/items' && r.method === 'GET');
    expect(route).toBeDefined();
    let union = 0;
    for (const stage of route!.stages) {
      if (stage.effects !== undefined) union |= stage.effects;
    }
    expect(union & StageEffects.HARDENS_HTTP).toBe(StageEffects.HARDENS_HTTP);
    expect(union & StageEffects.RATE_LIMITS).toBe(StageEffects.RATE_LIMITS);

    const res = await appFetch(app, new Request('http://localhost/tagged-class/items'));
    expect(res.status).toBe(200);
    await app.close();
  });

  it('preserves guard StageEffects when non-filter conditions bypass lowerToStageIr', async () => {
    const noopMw: Middleware = async (_ctx, next) => {
      await next();
    };
    const authGuard = tagStageEffects((() => true) as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

    @Controller('/guard-mw-bypass')
    @UseMiddleware(noopMw as unknown as MiddlewareFn)
    @UseGuard(authGuard as unknown as GuardFn)
    class GuardMwController {
      @Post('/mutate')
      mutate() {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [GuardMwController]);
    await app.ready();

    const compiled = app.compile();
    const route = compiled.ir.routes.find((r) => r.pattern === '/guard-mw-bypass/mutate' && r.method === 'POST');
    expect(route).toBeDefined();
    let union = 0;
    for (const stage of route!.stages) {
      if (stage.effects !== undefined) union |= stage.effects;
    }
    expect(union & StageEffects.ENFORCES_AUTHN).toBe(StageEffects.ENFORCES_AUTHN);

    const res = await appFetch(app, new Request('http://localhost/guard-mw-bypass/mutate', { method: 'POST' }));
    expect(res.status).toBe(200);
    await app.close();
  });

  it('fails closed instead of silently dropping an observer-injected security ONION stage during class telemetry fusion', async () => {
    const classMw = tagStageEffects(async (ctx, next) => {
      await next();
      ctx.set('x-class-mw', 'after');
    }, StageEffects.HARDENS_HTTP);

    @Controller('/injected-sec')
    @UseMiddleware(classMw as unknown as MiddlewareFn)
    class InjectedSecController {
      @Get('/secret')
      secret() {
        return { secret: 'leaked' };
      }
    }

    const injectedSec = tagStageEffects(async (ctx) => {
      ctx.json({ denied: true }, 401);
    }, StageEffects.ENFORCES_AUTHN);

    const app = createApp({ router: createRouter() });
    registerControllers(app, [InjectedSecController]);
    const tel = createTelemetry({ serviceName: 'injected-sec-test' });
    app.use(tel.middleware());
    app.addPlanObserver({
      name: 'inject-auth-before-handler',
      order: 10,
      observe(builder) {
        const idx = builder.routes.findIndex((r) => r.pattern === '/injected-sec/secret');
        const hIdx = builder.routes[idx]!.stages.findLastIndex((s) => s.kind === StageKind.HANDLER);
        builder.addStage(
          idx,
          {
            kind: StageKind.ONION,
            name: 'injectedSec',
            fn: injectedSec,
            effects: StageEffects.ENFORCES_AUTHN,
            securityCapabilities: ['authn'],
          },
          hIdx,
        );
      },
    });

    await app.ready();
    expect(() => app.compile()).toThrow(/IR-INV-08|NR_IR_INVARIANT_VIOLATION/);
    await app.close();
  });
});
