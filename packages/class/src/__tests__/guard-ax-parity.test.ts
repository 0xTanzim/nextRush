import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { Injectable } from '@nextrush/di';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  GUARD_DENY_STATUS_KEY,
  ROUTE_METADATA,
  StageEffects,
  StageKind,
  TENANCY_STAGE_KEY,
  classifySecurityCapabilities,
  classifyStageEffects,
  forwardStageMeta,
  isTenancyStage,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Middleware, TelemetryObserver } from '@nextrush/types';
import {
  AuthPolicy,
  Catch,
  ClassError,
  Controller,
  Get,
  GuardForbiddenError,
  GuardUnauthorizedError,
  Post,
  Public,
  UseFilter,
  UseGuard,
  UseInterceptor,
  UseMiddleware,
  defineController,
  getControllerMetadata,
  registerControllers,
  type CanActivate,
  type ExceptionFilter,
  type GuardContext,
  type RouteContext,
} from '../index.js';

interface AxDoctorReport {
  readonly checks: readonly {
    readonly code: string;
    readonly target: string;
    readonly message: string;
  }[];
}

interface AxTraceReport {
  readonly status: number;
  readonly hops: readonly { readonly name: string }[];
  readonly attribution?: { readonly culprit?: string };
}

interface AxEngine {
  doctor(app: ReturnType<typeof createApp>, options?: { readonly profile?: string }): AxDoctorReport;
  trace(
    app: ReturnType<typeof createApp>,
    path: string,
    options?: { readonly method?: string },
  ): Promise<AxTraceReport>;
}

const AX_SOURCE_ENTRY = new URL('../../../ax/src/index.js', import.meta.url).href;
const { doctor, trace } = (await import(AX_SOURCE_ENTRY)) as AxEngine;

function makeApp(telemetryObserver?: TelemetryObserver) {
  const app = createApp({ router: createRouter() });
  if (telemetryObserver !== undefined) {
    app.setTelemetryObserver(telemetryObserver);
  }
  return app;
}

function readRouteAuthPolicyFromApp(
  app: ReturnType<typeof makeApp>,
  method: string,
  pattern: string,
): unknown {
  const compiled = app.compile();
  const route = compiled.ir.routes.find((r) => r.method === method && r.pattern === pattern);
  const meta = route?.metadata as Record<string, unknown> | undefined;
  return meta?.['authPolicy'];
}

function makeSampledObserver(): TelemetryObserver {
  let seq = 1;
  return {
    onRequestStart: () => ({ traceCtx: { sampled: true } }),
    onRequestEnd: () => undefined,
    onStageStart: (_tok, stage, name) => ({ id: seq++, stage, name }),
    onStageEnd: () => undefined,
  };
}

describe('@nextrush/class guard and AX parity', () => {
  describe('@Public() and @AuthPolicy() inheritance and conflict matrix', () => {
    it('overrides base controller authorized policy with child controller public policy', async () => {
      @AuthPolicy('authorized')
      class BaseController {
        @Post('/items')
        create() {
          return { ok: true };
        }
      }

      @Controller('/child-public')
      @Public()
      class ChildController extends BaseController {}

      const app = makeApp();
      registerControllers(app, [ChildController]);
      await app.ready();

      const meta = getControllerMetadata(ChildController);
      expect(meta?.authPolicy).toBe('public');
      const report = doctor(app, { profile: 'strict-api' });
      expect(readRouteAuthPolicyFromApp(app, 'POST', '/child-public/items')).toBe('public');

      const compiled = app.compile();
      const route = compiled.ir.routes.find((r) => r.pattern === '/child-public/items');
      const desc = Object.getOwnPropertyDescriptor(route?.metadata ?? {}, 'authPolicy');
      expect(desc?.value).toBe('public');
      expect(desc?.get).toBeUndefined();
      expect(desc?.set).toBeUndefined();
      expect(
        report.checks.filter(
          (c) =>
            c.target === 'POST /child-public/items' &&
            (c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' ||
              c.code === 'NR_SEC_UNAUTHORIZED_MUTATION'),
        ),
      ).toEqual([]);

      const handler = toFetchHandler(app);
      const res = await handler(new Request('http://localhost/child-public/items', { method: 'POST' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    });

    it('overrides controller public policy with method authorized policy', async () => {
      @Controller('/ctrl-public')
      @Public()
      class MixedController {
        @Get('/open')
        open() {
          return { open: true };
        }

        @Post('/admin')
        @AuthPolicy('authorized')
        admin() {
          return { admin: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [MixedController]);
      await app.ready();

      const report = doctor(app, { profile: 'strict-api' });
      expect(readRouteAuthPolicyFromApp(app, 'GET', '/ctrl-public/open')).toBe('public');
      expect(readRouteAuthPolicyFromApp(app, 'POST', '/ctrl-public/admin')).toBe('authorized');
      expect(
        report.checks.some(
          (c) =>
            c.target === 'POST /ctrl-public/admin' &&
            c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION',
        ),
      ).toBe(true);
    });

    it('overrides base method public policy with child method authorized policy', async () => {
      @Controller('/override-base')
      class BaseMethodController {
        @Post('/action')
        @Public()
        action() {
          return { from: 'base' };
        }
      }

      @Controller('/override-child')
      class ChildMethodController extends BaseMethodController {
        @Post('/action')
        @AuthPolicy('authorized')
        override action() {
          return { from: 'child' };
        }
      }

      const app = makeApp();
      registerControllers(app, [ChildMethodController]);
      await app.ready();

      expect(readRouteAuthPolicyFromApp(app, 'POST', '/override-child/action')).toBe('authorized');
    });

    it('keeps base method public policy when child controller declares authorized without overriding method', async () => {
      @AuthPolicy('public')
      class BaseCtrl {
        @Post('/health')
        @Public()
        health() {
          return { ok: true };
        }
      }

      @Controller('/inherited-method')
      @AuthPolicy('authorized')
      class ChildCtrl extends BaseCtrl {}

      const app = makeApp();
      registerControllers(app, [ChildCtrl]);
      await app.ready();

      expect(readRouteAuthPolicyFromApp(app, 'POST', '/inherited-method/health')).toBe('public');
    });

    it('allows repeated identical @Public() decorators on the same class and method', async () => {
      @Controller('/repeat-public')
      @Public()
      @Public()
      class RepeatPublicController {
        @Post('/ping')
        @Public()
        @Public()
        ping() {
          return { pong: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [RepeatPublicController]);
      await app.ready();

      expect(readRouteAuthPolicyFromApp(app, 'POST', '/repeat-public/ping')).toBe('public');
    });

    it('throws ClassError fail-closed when conflicting @Public() and @AuthPolicy() decorate the same target', () => {
      expect(() => {
        @Controller('/conflict-class')
        @Public()
        @AuthPolicy('authorized')
        class ConflictClassController {}
        return ConflictClassController;
      }).toThrow(ClassError);

      expect(() => {
        @Controller('/conflict-method')
        class ConflictMethodController {
          @Post('/boom')
          @Public()
          @AuthPolicy('authorized')
          boom() {
            return {};
          }
        }
        return ConflictMethodController;
      }).toThrow(ClassError);
    });

    it('supports TC39 Stage 3 metadata conflict detection and inheritance', () => {
      const baseMeta: Record<PropertyKey, unknown> = {};
      const childMeta: Record<PropertyKey, unknown> = Object.create(baseMeta) as Record<PropertyKey, unknown>;

      class Stage3Base {
        action() {
          return {};
        }
      }
      class Stage3Child extends Stage3Base {
        override action() {
          return {};
        }
      }

      Public()(Stage3Base.prototype.action as never, {
        kind: 'method',
        name: 'action',
        metadata: baseMeta,
      });
      Post('/action')(Stage3Base.prototype.action as never, {
        kind: 'method',
        name: 'action',
        metadata: baseMeta,
      });
      Controller('/s3-base')(Stage3Base as never, {
        kind: 'class',
        name: 'Stage3Base',
        metadata: baseMeta,
      });

      AuthPolicy('authorized')(Stage3Child.prototype.action as never, {
        kind: 'method',
        name: 'action',
        metadata: childMeta,
      });
      expect(() =>
        Public()(Stage3Child.prototype.action as never, {
          kind: 'method',
          name: 'action',
          metadata: childMeta,
        }),
      ).toThrow(ClassError);

      Post('/action')(Stage3Child.prototype.action as never, {
        kind: 'method',
        name: 'action',
        metadata: childMeta,
      });
      Controller('/s3-child')(Stage3Child as never, {
        kind: 'class',
        name: 'Stage3Child',
        metadata: childMeta,
      });

      const meta = getControllerMetadata(Stage3Child);
      expect(meta?.routes.find((r) => r.handlerName === 'action')?.authPolicy).toBe('authorized');
    });

    it('throws ClassError with CLASS_INVALID_AUTH_POLICY for invalid @AuthPolicy() and defineController() values', () => {
      let caughtDecorator: unknown;
      try {
        AuthPolicy('invalid' as never);
      } catch (err) {
        caughtDecorator = err;
      }
      expect(caughtDecorator).toBeInstanceOf(ClassError);
      expect((caughtDecorator as ClassError).code).toBe('CLASS_INVALID_AUTH_POLICY');

      class BadDefCtrl {
        ok() {
          return { ok: true };
        }
      }
      let caughtDef: unknown;
      try {
        defineController({
          target: BadDefCtrl,
          authPolicy: 'invalid' as never,
          routes: [{ method: 'GET', path: '/ok', handler: 'ok' }],
        });
      } catch (err) {
        caughtDef = err;
      }
      expect(caughtDef).toBeInstanceOf(ClassError);
      expect((caughtDef as ClassError).code).toBe('CLASS_INVALID_AUTH_POLICY');
    });
  });

  describe('guard StageEffects and SecurityCapabilities propagation', () => {
    it('extracts effects and capabilities from request-scoped and class-tagged singleton guards including on non-lowered routes', async () => {
      @Injectable({ scope: 'request' })
      class RequestScopedAuthGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(
        RequestScopedAuthGuard as unknown as Middleware,
        StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
      );

      class SingletonHmacGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagSecurityCapabilities(SingletonHmacGuard as unknown as Middleware, ['webhook-hmac']);

      class ProtoTaggedAuthGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(
        ProtoTaggedAuthGuard.prototype.canActivate as unknown as Middleware,
        StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
      );

      const passInterceptor = (_ctx: RouteContext, next: () => unknown) => next();

      @Controller('/sec-meta')
      class SecMetaController {
        @Post('/req-lowered')
        @UseGuard(RequestScopedAuthGuard)
        reqLowered() {
          return { ok: true };
        }

        @Post('/req-non-lowered')
        @UseGuard(RequestScopedAuthGuard)
        @UseInterceptor(passInterceptor)
        reqNonLowered() {
          return { ok: true };
        }

        @Post('/hmac-lowered')
        @AuthPolicy('webhook-hmac')
        @UseGuard(SingletonHmacGuard)
        hmacLowered() {
          return { ok: true };
        }

        @Post('/hmac-non-lowered')
        @AuthPolicy('webhook-hmac')
        @UseGuard(SingletonHmacGuard)
        @UseInterceptor(passInterceptor)
        hmacNonLowered() {
          return { ok: true };
        }

        @Post('/proto-non-lowered')
        @UseGuard(ProtoTaggedAuthGuard)
        @UseInterceptor(passInterceptor)
        protoNonLowered() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [SecMetaController]);
      await app.ready();

      const compiled = app.compile();
      for (const pattern of [
        '/sec-meta/req-lowered',
        '/sec-meta/req-non-lowered',
        '/sec-meta/proto-non-lowered',
      ]) {
        const route = compiled.ir.routes.find((r) => r.method === 'POST' && r.pattern === pattern)!;
        const handlerOrStages = route.stages;
        let combinedEffects = 0;
        for (const s of handlerOrStages) combinedEffects |= classifyStageEffects(s.fn);
        expect(combinedEffects & StageEffects.ENFORCES_AUTHN).toBe(StageEffects.ENFORCES_AUTHN);
        expect(combinedEffects & StageEffects.ENFORCES_AUTHZ).toBe(StageEffects.ENFORCES_AUTHZ);
      }

      for (const pattern of ['/sec-meta/hmac-lowered', '/sec-meta/hmac-non-lowered']) {
        const route = compiled.ir.routes.find((r) => r.method === 'POST' && r.pattern === pattern)!;
        const caps = route.stages.flatMap((s) => classifySecurityCapabilities(s.fn));
        expect(caps).toContain('webhook-hmac');
      }

      const report = doctor(app, { profile: 'strict-api' });
      const relevantTargets = new Set([
        'POST /sec-meta/req-lowered',
        'POST /sec-meta/req-non-lowered',
        'POST /sec-meta/hmac-lowered',
        'POST /sec-meta/hmac-non-lowered',
        'POST /sec-meta/proto-non-lowered',
      ]);
      const violations = report.checks.filter(
        (c) =>
          relevantTargets.has(c.target) &&
          (c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' ||
            c.code === 'NR_SEC_UNAUTHORIZED_MUTATION' ||
            c.code === 'NR_SEC_OPAQUE_GUARD'),
      );
      expect(violations).toEqual([]);
    });

    it('forwards middleware effects and capabilities on non-lowered routes', async () => {
      const hmacMw: Middleware = async (_ctx, next) => next();
      tagSecurityCapabilities(hmacMw, ['webhook-hmac']);
      tagStageEffects(hmacMw, StageEffects.RATE_LIMITS);
      const passInterceptor = (_ctx: RouteContext, next: () => unknown) => next();

      @Controller('/mw-non-lowered')
      class MwController {
        @Post('/hook')
        @AuthPolicy('webhook-hmac')
        @UseMiddleware(hmacMw as never)
        @UseInterceptor(passInterceptor)
        hook() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [MwController]);
      await app.ready();
      const route = app
        .compile()
        .ir.routes.find((r) => r.method === 'POST' && r.pattern === '/mw-non-lowered/hook')!;
      const handlerStage = route.stages.find(
        (s) => (s.fn as unknown as Record<symbol, unknown>)[ROUTE_METADATA] !== undefined,
      )!;
      expect(classifyStageEffects(handlerStage.fn) & StageEffects.RATE_LIMITS).toBe(
        StageEffects.RATE_LIMITS,
      );
      expect(classifySecurityCapabilities(handlerStage.fn)).toContain('webhook-hmac');
    });

    it('preserves guard and middleware effects and capabilities when telemetryObserver is set before registerControllers', async () => {
      class AuthGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(
        AuthGuard as unknown as Middleware,
        StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
      );

      const hmacMw: Middleware = async (_ctx, next) => next();
      tagSecurityCapabilities(hmacMw, ['webhook-hmac']);
      tagStageEffects(hmacMw, StageEffects.RATE_LIMITS);

      @Controller('/obs-meta')
      class ObsCtrl {
        @Post('/guarded')
        @UseGuard(AuthGuard)
        guarded() {
          return { ok: true };
        }

        @Post('/webhook')
        @AuthPolicy('webhook-hmac')
        @UseMiddleware(hmacMw as never)
        webhook() {
          return { ok: true };
        }
      }

      const app = makeApp(makeSampledObserver());
      registerControllers(app, [ObsCtrl]);
      await app.ready();

      const compiled = app.compile();
      const guardedRoute = compiled.ir.routes.find(
        (r) => r.method === 'POST' && r.pattern === '/obs-meta/guarded',
      )!;
      let guardedEffects = 0;
      for (const s of guardedRoute.stages) guardedEffects |= classifyStageEffects(s.fn);
      expect(guardedEffects & StageEffects.ENFORCES_AUTHN).toBe(StageEffects.ENFORCES_AUTHN);
      expect(guardedEffects & StageEffects.ENFORCES_AUTHZ).toBe(StageEffects.ENFORCES_AUTHZ);

      const webhookRoute = compiled.ir.routes.find(
        (r) => r.method === 'POST' && r.pattern === '/obs-meta/webhook',
      )!;
      let webhookEffects = 0;
      for (const s of webhookRoute.stages) webhookEffects |= classifyStageEffects(s.fn);
      const webhookCaps = webhookRoute.stages.flatMap((s) => classifySecurityCapabilities(s.fn));
      expect(webhookEffects & StageEffects.RATE_LIMITS).toBe(StageEffects.RATE_LIMITS);
      expect(webhookCaps).toContain('webhook-hmac');

      const report = doctor(app, { profile: 'strict-api' });
      const violations = report.checks.filter(
        (c) =>
          (c.target === 'POST /obs-meta/guarded' || c.target === 'POST /obs-meta/webhook') &&
          (c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION' ||
            c.code === 'NR_SEC_UNAUTHORIZED_MUTATION'),
      );
      expect(violations).toEqual([]);
    });
  });

  describe('multi-guard opaque detection and per-guard trace attribution', () => {
    it('flags untagged MysteryCustomGuard even when preceded by AuthNGuard and attributes trace culprit', async () => {
      class AuthNGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(AuthNGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      class MysteryCustomGuard implements CanActivate {
        canActivate() {
          return false;
        }
      }

      @Controller('/multi-guard')
      class MultiGuardController {
        @Post('/secret')
        @UseGuard(AuthNGuard, MysteryCustomGuard)
        secret() {
          return { secret: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [MultiGuardController]);

      const report = doctor(app, { profile: 'strict-api' });
      const opaque = report.checks.find(
        (c) => c.target === 'POST /multi-guard/secret' && c.code === 'NR_SEC_OPAQUE_GUARD',
      );
      expect(opaque).toBeDefined();
      expect(opaque?.message).toContain('MysteryCustomGuard');
      expect(opaque?.message).not.toContain('AuthNGuard');

      const traced = await trace(app, '/multi-guard/secret', { method: 'POST' });
      expect(traced.status).toBe(403);
      const guardHops = traced.hops.filter((h) => h.name === 'AuthNGuard' || h.name === 'MysteryCustomGuard');
      expect(guardHops.map((h) => h.name)).toEqual(['AuthNGuard', 'MysteryCustomGuard']);
      expect(traced.attribution?.culprit).toBe('MysteryCustomGuard');
    });
  });

  describe('401 vs 403 deny status parity across all execution paths', () => {
    it('returns 401 for ENFORCES_AUTHN-only and explicit GUARD_DENY_STATUS_KEY=401 guards, and 403 for authz/default guards', async () => {
      class AuthNOnlySyncGuard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      tagStageEffects(AuthNOnlySyncGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      class AuthNOnlyAsyncGuard implements CanActivate {
        async canActivate() {
          await Promise.resolve();
          return false;
        }
      }
      tagStageEffects(AuthNOnlyAsyncGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      class Explicit401Guard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      (Explicit401Guard as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 401;

      class AuthZDenyGuard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      tagStageEffects(
        AuthZDenyGuard as unknown as Middleware,
        StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
      );

      class AllowAuthNGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(AllowAuthNGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      @Injectable({ scope: 'request' })
      class ReqScopedAuthNGuard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      tagStageEffects(ReqScopedAuthNGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      @Catch(GuardUnauthorizedError)
      class Custom401Filter implements ExceptionFilter<GuardUnauthorizedError> {
        catch(_err: GuardUnauthorizedError, ctx: RouteContext) {
          ctx.json({ caught: 'unauthorized' }, 401);
        }
      }

      @Catch(GuardForbiddenError)
      class Custom403Filter implements ExceptionFilter<GuardForbiddenError> {
        catch(_err: GuardForbiddenError, ctx: RouteContext) {
          ctx.json({ caught: 'forbidden' }, 403);
        }
      }

      const passInterceptor = (_ctx: RouteContext, next: () => unknown) => next();
      const passMiddleware = (_ctx: RouteContext, next: () => unknown) => next();

      @Controller('/deny-parity')
      class DenyParityController {
        @Get('/direct-401-sync')
        @UseGuard(AuthNOnlySyncGuard)
        direct401Sync() {
          return { ok: true };
        }

        @Get('/direct-401-async')
        @UseGuard(AuthNOnlyAsyncGuard)
        direct401Async() {
          return { ok: true };
        }

        @Get('/direct-explicit-401')
        @UseGuard(Explicit401Guard)
        directExplicit401() {
          return { ok: true };
        }

        @Get('/direct-403-authz')
        @UseGuard(AuthZDenyGuard)
        direct403Authz() {
          return { ok: true };
        }

        @Get('/req-scoped-401')
        @UseGuard(ReqScopedAuthNGuard)
        reqScoped401() {
          return { ok: true };
        }

        @Get('/composed-401')
        @UseGuard(AllowAuthNGuard, AuthNOnlySyncGuard)
        @UseInterceptor(passInterceptor)
        @UseMiddleware(passMiddleware)
        composed401() {
          return { ok: true };
        }

        @Get('/composed-401-async')
        @UseGuard(AllowAuthNGuard, AuthNOnlyAsyncGuard)
        @UseInterceptor(passInterceptor)
        @UseMiddleware(passMiddleware)
        composed401Async() {
          return { ok: true };
        }

        @Get('/composed-403')
        @UseGuard(AllowAuthNGuard, AuthZDenyGuard)
        @UseInterceptor(passInterceptor)
        @UseMiddleware(passMiddleware)
        composed403() {
          return { ok: true };
        }

        @Get('/filter-401')
        @UseGuard(AuthNOnlySyncGuard)
        @UseFilter(Custom401Filter, Custom403Filter)
        filter401() {
          return { ok: true };
        }

        @Get('/filter-403')
        @UseGuard(AuthZDenyGuard)
        @UseFilter(Custom401Filter, Custom403Filter)
        filter403() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [DenyParityController]);
      const handler = toFetchHandler(app);

      expect((await handler(new Request('http://localhost/deny-parity/direct-401-sync'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/direct-401-async'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/direct-explicit-401'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/direct-403-authz'))).status).toBe(403);
      expect((await handler(new Request('http://localhost/deny-parity/req-scoped-401'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/composed-401'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/composed-401-async'))).status).toBe(401);
      expect((await handler(new Request('http://localhost/deny-parity/composed-403'))).status).toBe(403);

      const f401 = await handler(new Request('http://localhost/deny-parity/filter-401'));
      expect(f401.status).toBe(401);
      expect(await f401.json()).toEqual({ caught: 'unauthorized' });

      const f403 = await handler(new Request('http://localhost/deny-parity/filter-403'));
      expect(f403.status).toBe(403);
      expect(await f403.json()).toEqual({ caught: 'forbidden' });

      const obsApp = makeApp(makeSampledObserver());
      registerControllers(obsApp, [DenyParityController]);
      const obsHandler = toFetchHandler(obsApp);

      expect((await obsHandler(new Request('http://localhost/deny-parity/direct-401-sync'))).status).toBe(401);
      expect((await obsHandler(new Request('http://localhost/deny-parity/direct-401-async'))).status).toBe(401);
      expect((await obsHandler(new Request('http://localhost/deny-parity/direct-explicit-401'))).status).toBe(401);
      expect((await obsHandler(new Request('http://localhost/deny-parity/direct-403-authz'))).status).toBe(403);
      expect((await obsHandler(new Request('http://localhost/deny-parity/composed-401'))).status).toBe(401);
      expect((await obsHandler(new Request('http://localhost/deny-parity/composed-403'))).status).toBe(403);

      const obsFilter401 = await obsHandler(new Request('http://localhost/deny-parity/filter-401'));
      expect(obsFilter401.status).toBe(401);
      expect(await obsFilter401.json()).toEqual({ caught: 'unauthorized' });
    });

    it('supports GuardContext type on function guards returning false with ENFORCES_AUTHN', async () => {
      const fnGuard = (_ctx: GuardContext) => false;
      tagStageEffects(fnGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      @Controller('/fn-guard')
      class FnGuardController {
        @Get('/blocked')
        @UseGuard(fnGuard)
        blocked() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [FnGuardController]);
      const res = await toFetchHandler(app)(new Request('http://localhost/fn-guard/blocked'));
      expect(res.status).toBe(401);
    });

    it('respects explicit GUARD_DENY_STATUS_KEY=403 override on an ENFORCES_AUTHN-only guard', async () => {
      class AuthNForced403Guard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      tagStageEffects(AuthNForced403Guard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);
      (AuthNForced403Guard as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 403;

      @Controller('/override-403')
      class Override403Controller {
        @Get('/blocked')
        @UseGuard(AuthNForced403Guard)
        blocked() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [Override403Controller]);
      const res = await toFetchHandler(app)(new Request('http://localhost/override-403/blocked'));
      expect(res.status).toBe(403);
    });

    it('emits 404 nextrush.error.v1 NOT_FOUND for GUARD_DENY_STATUS_KEY=404 across direct, async, composed, and telemetry-observed paths', async () => {
      class SyncMaskedGuard implements CanActivate {
        canActivate() {
          return false;
        }
      }
      (SyncMaskedGuard as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;

      class AsyncMaskedGuard implements CanActivate {
        async canActivate() {
          await Promise.resolve();
          return false;
        }
      }
      (AsyncMaskedGuard as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;

      class PassInterceptor {
        intercept(_ctx: unknown, next: () => Promise<unknown>) {
          return next();
        }
      }

      @Controller('/masked-404')
      class Masked404Controller {
        @Get('/direct')
        @UseGuard(SyncMaskedGuard)
        direct() {
          return { ok: true };
        }

        @Get('/async')
        @UseGuard(AsyncMaskedGuard)
        asyncRoute() {
          return { ok: true };
        }

        @Get('/composed')
        @UseInterceptor(PassInterceptor)
        @UseGuard(SyncMaskedGuard)
        composed() {
          return { ok: true };
        }
      }

      for (const observed of [false, true]) {
        const app = makeApp();
        if (observed) {
          app.setTelemetryObserver({
            onRequestStart: () => ({}),
            onRequestEnd: () => undefined,
            isSampled: () => false,
            startStage: () => undefined,
            endStage: () => undefined,
          } as unknown as Parameters<typeof app.setTelemetryObserver>[0]);
        }
        registerControllers(app, [Masked404Controller]);
        const fetch = toFetchHandler(app);
        for (const path of ['/masked-404/direct', '/masked-404/async', '/masked-404/composed']) {
          const res = await fetch(new Request(`http://localhost${path}`));
          expect(res.status, `observed=${String(observed)} path=${path}`).toBe(404);
          const body = (await res.json()) as { schema?: string; code?: string; status?: number };
          expect(body.schema).toBe('nextrush.error.v1');
          expect(body.code).toBe('NOT_FOUND');
          expect(body.status).toBe(404);
        }
      }
    });

    it('rejects auth guard registered ahead of a tenancy guard at route compilation with TENANT_CONFIG_INVALID', () => {
      class AuthGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      tagStageEffects(AuthGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

      class TenancyGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      (TenancyGuard as unknown as Record<symbol, boolean>)[TENANCY_STAGE_KEY] = true;

      @Controller('/inverted')
      class InvertedController {
        @Get('/items')
        @UseGuard(AuthGuard, TenancyGuard)
        items() {
          return { ok: true };
        }
      }

      const app = makeApp();
      expect(() => registerControllers(app, [InvertedController])).toThrow(
        expect.objectContaining({ code: 'TENANT_CONFIG_INVALID' })
      );
    });

    it('accepts canonical @nextrush/types Middleware directly inside @UseMiddleware', async () => {
      const coreMw: Middleware = (ctx, next) => {
        ctx.set('x-core-mw', 'applied');
        return next();
      };

      @Controller('/core-mw')
      @UseMiddleware(coreMw)
      class CoreMwController {
        @Get('/ping')
        ping() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [CoreMwController]);
      const res = await toFetchHandler(app)(new Request('http://localhost/core-mw/ping'));
      expect(res.status).toBe(200);
      expect(res.headers.get('x-core-mw')).toBe('applied');
    });

    it('propagates TENANCY_STAGE_KEY onto lowered guard stages and fused route handlers', async () => {
      const baseTenancyMw: Middleware = (_ctx, next) => next();
      Object.defineProperty(baseTenancyMw, TENANCY_STAGE_KEY, {
        value: true,
        enumerable: false,
        configurable: true,
      });
      const wrappedTenancyMw = forwardStageMeta(baseTenancyMw, (_ctx, next) => next());

      class TenancyGuard implements CanActivate {
        canActivate() {
          return true;
        }
      }
      (TenancyGuard as unknown as Record<symbol, boolean>)[TENANCY_STAGE_KEY] = true;

      class WrappedFilter implements ExceptionFilter {
        catch() {}
      }

      @Controller('/tenancy-lowered')
      class LoweredTenancyController {
        @Get('/items')
        @UseGuard(TenancyGuard)
        items() {
          return { ok: true };
        }
      }

      @Controller('/tenancy-fused')
      class FusedTenancyController {
        @Get('/items')
        @UseGuard(TenancyGuard)
        @UseFilter(WrappedFilter)
        items() {
          return { ok: true };
        }

        @Get('/mw')
        @UseMiddleware(wrappedTenancyMw)
        @UseFilter(WrappedFilter)
        mwItems() {
          return { ok: true };
        }
      }

      const app = makeApp();
      registerControllers(app, [LoweredTenancyController, FusedTenancyController]);
      await app.ready();
      const ir = app.compile().ir;

      const loweredRoute = ir.routes.find((r) => r.pattern === '/tenancy-lowered/items');
      const fusedGuardRoute = ir.routes.find((r) => r.pattern === '/tenancy-fused/items');
      const fusedMwRoute = ir.routes.find((r) => r.pattern === '/tenancy-fused/mw');

      expect(loweredRoute?.stages.some((s) => s.kind === StageKind.GUARD && isTenancyStage(s.fn))).toBe(true);
      expect(fusedGuardRoute?.stages.some((s) => s.kind === StageKind.HANDLER && isTenancyStage(s.fn))).toBe(true);
      expect(fusedMwRoute?.stages.some((s) => s.kind === StageKind.HANDLER && isTenancyStage(s.fn))).toBe(true);
    });
  });
});
