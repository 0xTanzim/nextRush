import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { Service } from '@nextrush/di';
import {
  Controller,
  Get,
  GuardEffects,
  Module,
  Public,
  UseGuard,
  registerModule,
  type CanActivate,
  type GuardContext,
} from '../index.js';

describe('compile-time @Public() elision for global appGuards', () => {
  it('elides global appGuards marked skipOnPublic on @Public() routes/controllers while keeping explicit route guards', async () => {
    let globalGuardRuns = 0;
    let explicitGuardRuns = 0;

    @Service()
    @GuardEffects('authn', { denyStatus: 401, skipOnPublic: true })
    class GlobalSessionGuard implements CanActivate {
      canActivate(ctx: GuardContext): boolean {
        globalGuardRuns++;
        return ctx.get('x-session') === 'valid';
      }
    }

    @Service()
    @GuardEffects('validates')
    class ExplicitAdminGuard implements CanActivate {
      canActivate(ctx: GuardContext): boolean {
        explicitGuardRuns++;
        return ctx.get('x-admin') === '1';
      }
    }

    @Controller('/verify')
    @Public()
    class PublicVerifyController {
      @Get('/token')
      verify() {
        return { verified: true };
      }
    }

    @Controller('/users')
    class UsersController {
      @Get('/me')
      me() {
        return { user: 'ada' };
      }

      @Get('/public-info')
      @Public()
      publicInfo() {
        return { public: true };
      }

      @Get('/public-but-explicit')
      @Public()
      @UseGuard(ExplicitAdminGuard)
      publicExplicit() {
        return { guarded: true };
      }
    }

    @Module({
      controllers: [PublicVerifyController, UsersController],
      providers: [GlobalSessionGuard, ExplicitAdminGuard],
    })
    class AppModule {}

    const app = createApp({ router: createRouter() });
    const reg = registerModule(app, AppModule, {
      prefix: '/api',
      guards: [GlobalSessionGuard],
    });
    const handler = toFetchHandler(app);

    const publicCtrlRes = await handler(new Request('http://localhost/api/verify/token'));
    expect(publicCtrlRes.status).toBe(200);
    expect(await publicCtrlRes.json()).toEqual({ verified: true });
    expect(globalGuardRuns).toBe(0);

    const publicMethodRes = await handler(new Request('http://localhost/api/users/public-info'));
    expect(publicMethodRes.status).toBe(200);
    expect(await publicMethodRes.json()).toEqual({ public: true });
    expect(globalGuardRuns).toBe(0);

    const publicExplicitDenied = await handler(new Request('http://localhost/api/users/public-but-explicit'));
    expect(publicExplicitDenied.status).toBe(403);
    expect(globalGuardRuns).toBe(0);
    expect(explicitGuardRuns).toBe(1);

    const protectedDenied = await handler(new Request('http://localhost/api/users/me'));
    expect(protectedDenied.status).toBe(401);
    expect(globalGuardRuns).toBe(1);

    const protectedAllowed = await handler(
      new Request('http://localhost/api/users/me', { headers: { 'x-session': 'valid' } }),
    );
    expect(protectedAllowed.status).toBe(200);
    expect(globalGuardRuns).toBe(2);

    const verifyRoute = reg.graph.routes.find((r) => r.path === '/api/verify/token');
    expect(verifyRoute?.guardCount).toBe(0);
  });
});
