import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  GUARD_DENY_STATUS_KEY,
  GUARD_SKIP_ON_OPTIONAL_KEY,
  GUARD_SKIP_ON_PUBLIC_KEY,
  StageEffects,
  StageKind,
  TENANCY_STAGE_KEY,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import {
  AuthPolicy,
  Body,
  ClassError,
  Controller,
  createToken,
  Get,
  GuardEffects,
  Module,
  ModuleVisibilityError,
  Post,
  Public,
  registerModule,
  registerModuleAsync,
  Service,
  UseGuard,
  type CanActivate,
  type GuardContext,
} from '../index.js';

function makeAuthGuard(name: string, skipOnOptional = true): (ctx: GuardContext) => boolean {
  const fn = (_ctx: GuardContext) => false;
  tagStage(fn as unknown as Middleware, StageKind.GUARD);
  tagStageEffects(fn as unknown as Middleware, StageEffects.ENFORCES_AUTHN);
  Object.defineProperty(fn, 'name', { value: name, configurable: true });
  Object.defineProperty(fn, GUARD_SKIP_ON_PUBLIC_KEY, { value: true, configurable: true });
  if (skipOnOptional) {
    Object.defineProperty(fn, GUARD_SKIP_ON_OPTIONAL_KEY, { value: true, configurable: true });
  }
  return fn;
}

function makeAuthzGuard(name: string): (ctx: GuardContext) => boolean {
  const fn = (_ctx: GuardContext) => true;
  tagStage(fn as unknown as Middleware, StageKind.GUARD);
  tagStageEffects(fn as unknown as Middleware, StageEffects.ENFORCES_AUTHZ);
  Object.defineProperty(fn, 'name', { value: name, configurable: true });
  return fn;
}

describe('route public/optional/tenancy elision, strict module encapsulation, and prefix conflict', () => {
  it('elides skipOnPublic guards at controller level, elides skipOnOptional on @AuthPolicy("optional"), and elides TenancyGuard on @Public({ tenant: "skip" })', async () => {
    let tenancyCalls = 0;
    const SessionGuard = makeAuthGuard('SessionGuard');
    const TenancyGuard = (_ctx: GuardContext) => {
      tenancyCalls++;
      return false;
    };
    tagStage(TenancyGuard as unknown as Middleware, StageKind.GUARD);
    tagStageEffects(TenancyGuard as unknown as Middleware, StageEffects.PARSES_IDENTITY);
    Object.defineProperty(TenancyGuard, TENANCY_STAGE_KEY, { value: true, configurable: true });

    @Controller('/demo')
    @UseGuard(SessionGuard)
    class DemoController {
      @Get('/public-ctrl-override')
      @Public({ tenant: 'skip' })
      pub() {
        return { ok: 'public' };
      }

      @Get('/optional')
      @AuthPolicy('optional')
      opt() {
        return { ok: 'optional' };
      }
    }

    @Module({ controllers: [DemoController] })
    class DemoModule {}

    const app = createApp({ router: createRouter() });
    registerModule(app, DemoModule, { guards: [TenancyGuard, SessionGuard] });
    const handler = toFetchHandler(app);

    const pubRes = await handler(new Request('http://localhost/demo/public-ctrl-override'));
    expect(pubRes.status).toBe(200);
    expect(await pubRes.json()).toEqual({ ok: 'public' });
    expect(tenancyCalls).toBe(0);

    const optRes = await handler(new Request('http://localhost/demo/optional'));
    expect(optRes.status).toBe(403);
    expect(tenancyCalls).toBe(1);
  });

  it('rejects same-target @Public() + AuthZ guard conflict, invalid @Body(nonSchema), and invalid @GuardEffects denyStatus', () => {
    const PermGuard = makeAuthzGuard('PermGuard');

    @Controller('/conflict')
    class ConflictController {
      @Post('/')
      @Public()
      @UseGuard(PermGuard)
      create() {
        return { ok: true };
      }
    }

    @Module({ controllers: [ConflictController] })
    class ConflictModule {}

    const app = createApp({ router: createRouter() });
    expect(() => registerModule(app, ConflictModule)).toThrow(ClassError);

    expect(() => {
      @Controller('/bad-body')
      class BadBodyController {
        @Post('/')
        create(@Body({ notASchema: true } as never) body: unknown) {
          return body;
        }
      }
      return BadBodyController;
    }).toThrow(ClassError);

    expect(() => {
      @GuardEffects('authz', { denyStatus: 500 as never })
      class BadGuard implements CanActivate {
        canActivate(): boolean {
          return true;
        }
      }
      return BadGuard;
    }).toThrow(ClassError);
  });

  it('returns 404 for GuardNotFoundError even when route middleware is present', async () => {
    const NotFoundGuard = (_ctx: GuardContext) => false;
    Object.defineProperty(NotFoundGuard, GUARD_DENY_STATUS_KEY, { value: 404, configurable: true });

    @Controller('/hidden')
    @UseGuard(NotFoundGuard)
    class HiddenController {
      @Get('/')
      show() {
        return { ok: true };
      }
    }

    @Module({ controllers: [HiddenController] })
    class HiddenModule {}

    const app = createApp({ router: createRouter() });
    registerModule(app, HiddenModule, {
      middlewares: [async (_ctx, next) => { await next(); }],
    });
    const handler = toFetchHandler(app);
    const res = await handler(new Request('http://localhost/hidden'));
    expect(res.status).toBe(404);
  });

  it('enforces strict module visibility on app guards, cross-module private guards, default-token overrides, transitive module re-exports, async static imports, and diamond prefix conflicts', async () => {
    @Service()
    class PrivateSecret {}

    @Service()
    class AppGuardLeakingSecret implements CanActivate {
      static readonly inject = [PrivateSecret] as const;
      readonly secret: PrivateSecret;
      constructor(secret: PrivateSecret) {
        this.secret = secret;
      }
      canActivate(): boolean {
        return Boolean(this.secret);
      }
    }

    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    @Module({ providers: [PrivateSecret] })
    class SecretModule {}

    @Module({ imports: [SecretModule], controllers: [PingController] })
    class AppMod1 {}

    const app1 = createApp({ router: createRouter() });
    expect(() => registerModule(app1, AppMod1, { guards: [AppGuardLeakingSecret] })).toThrow(
      ModuleVisibilityError,
    );

    const CFG = createToken<string>('app-cfg', { useValue: 'default' });
    @Controller('/cfg')
    class CfgController {
      static readonly inject = [CFG] as const;
      readonly cfg: string;
      constructor(cfg: string) {
        this.cfg = cfg;
      }
      @Get('/')
      show() {
        return { cfg: this.cfg };
      }
    }
    @Module({ controllers: [CfgController] })
    class FeatureMod {}

    @Module({ imports: [FeatureMod] })
    class RootOverrideMod {}

    const app2 = createApp({ router: createRouter() });
    registerModule(app2, RootOverrideMod, {
      providers: [{ provide: CFG, useValue: 'overridden' }],
    });
    const res2 = await toFetchHandler(app2)(new Request('http://localhost/cfg'));
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ cfg: 'overridden' });

    @Controller('/shared')
    class SharedCtrl {
      @Get('/')
      index() {
        return { ok: true };
      }
    }
    @Module({ controllers: [SharedCtrl] })
    class SharedCtrlMod {}

    @Module({ prefix: '/v1', imports: [SharedCtrlMod] })
    class V1Mod {}

    @Module({ prefix: '/v2', imports: [SharedCtrlMod] })
    class V2Mod {}

    @Module({ imports: [V1Mod, V2Mod] })
    class DiamondMod {}

    const app3 = createApp({ router: createRouter() });
    expect(() => registerModule(app3, DiamondMod)).toThrow(/conflicting prefixes/);

    const ASYNC_VAL = createToken<string>('async-val');
    class AsyncDynMod {}
    const asyncModPromise = Promise.resolve({
      module: AsyncDynMod,
      providers: [{ provide: ASYNC_VAL, useValue: 'from-async-static' }],
      exports: [ASYNC_VAL],
    });
    @Controller('/async-static')
    class AsyncStaticCtrl {
      static readonly inject = [ASYNC_VAL] as const;
      readonly val: string;
      constructor(val: string) {
        this.val = val;
      }
      @Get('/')
      show() {
        return { val: this.val };
      }
    }
    @Module({
      imports: [asyncModPromise as never],
      controllers: [AsyncStaticCtrl],
    })
    class StaticRootWithAsyncImport {}

    const app4 = createApp({ router: createRouter() });
    await registerModuleAsync(app4, StaticRootWithAsyncImport);
    const res4 = await toFetchHandler(app4)(new Request('http://localhost/async-static'));
    expect(res4.status).toBe(200);
    expect(await res4.json()).toEqual({ val: 'from-async-static' });
  });

  it('rejects diamond prefix conflicts when the re-imported wrapper module has only controller-bearing descendants', () => {
    @Controller('/leaf')
    class LeafCtrl {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    @Module({ controllers: [LeafCtrl] })
    class LeafMod {}

    @Module({ imports: [LeafMod] })
    class WrapperMod {}

    @Module({ prefix: '/v1', imports: [WrapperMod] })
    class V1Mod {}

    @Module({ prefix: '/v2', imports: [WrapperMod] })
    class V2Mod {}

    @Module({ imports: [V1Mod, V2Mod] })
    class DiamondWrapperMod {}

    const app = createApp({ router: createRouter() });
    expect(() => registerModule(app, DiamondWrapperMod)).toThrow(/conflicting prefixes/);
  });

  it('elides method-level TENANCY_STAGE_KEY guards when @Public({ tenant: "skip" }) is set', async () => {
    let tenancyCalls = 0;
    const MethodTenancyGuard = (_ctx: GuardContext) => {
      tenancyCalls++;
      return false;
    };
    tagStage(MethodTenancyGuard as unknown as Middleware, StageKind.GUARD);
    tagStageEffects(MethodTenancyGuard as unknown as Middleware, StageEffects.PARSES_IDENTITY);
    Object.defineProperty(MethodTenancyGuard, TENANCY_STAGE_KEY, {
      value: true,
      configurable: true,
    });

    @Controller('/method-tenancy')
    class MethodTenancyCtrl {
      @Get('/health')
      @UseGuard(MethodTenancyGuard)
      @Public({ tenant: 'skip' })
      health() {
        return { ok: true };
      }
    }

    @Module({ controllers: [MethodTenancyCtrl] })
    class MethodTenancyMod {}

    const app = createApp({ router: createRouter() });
    registerModule(app, MethodTenancyMod);
    const res = await toFetchHandler(app)(new Request('http://localhost/method-tenancy/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(tenancyCalls).toBe(0);
  });
});
