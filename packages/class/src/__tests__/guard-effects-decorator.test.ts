import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { StageEffects, classifyStageEffects, classifySecurityCapabilities } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { Service } from '@nextrush/di';
import {
  Controller,
  Get,
  GuardEffects,
  Post,
  UseGuard,
  registerControllers,
  type CanActivate,
  type GuardContext,
} from '../index.js';

describe('@GuardEffects decorator for DI CanActivate guards', () => {
  it('stamps StageEffects, optional denyStatus, and securityCapabilities on CanActivate guard classes', async () => {
    @Service()
    @GuardEffects(['authn', 'authz'])
    class PlatformAdminGuard implements CanActivate {
      canActivate(ctx: GuardContext): boolean {
        return ctx.get('x-admin') === '1';
      }
    }

    @Service()
    @GuardEffects('authn', { denyStatus: 401 })
    class SessionOnlyGuard implements CanActivate {
      canActivate(ctx: GuardContext): boolean {
        return ctx.get('x-session') === 'ok';
      }
    }

    @Service()
    @GuardEffects('authz', { denyStatus: 404, capabilities: ['webhook-hmac'] })
    class MaskedTenantGuard implements CanActivate {
      canActivate(): boolean {
        return false;
      }
    }

    expect(classifyStageEffects(PlatformAdminGuard as unknown as Middleware)).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
    );
    expect(classifyStageEffects(SessionOnlyGuard as unknown as Middleware)).toBe(
      StageEffects.ENFORCES_AUTHN,
    );
    expect(classifySecurityCapabilities(MaskedTenantGuard as unknown as Middleware)).toEqual([
      'authz',
      'webhook-hmac',
    ]);

    @Controller('/sec')
    class SecController {
      @Post('/admin')
      @UseGuard(PlatformAdminGuard)
      admin() {
        return { ok: true };
      }

      @Get('/me')
      @UseGuard(SessionOnlyGuard)
      me() {
        return { ok: true };
      }

      @Get('/masked')
      @UseGuard(MaskedTenantGuard)
      masked() {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [SecController]);
    const handler = toFetchHandler(app);

    expect((await handler(new Request('http://localhost/sec/admin', { method: 'POST' }))).status).toBe(403);
    expect(
      (
        await handler(
          new Request('http://localhost/sec/admin', {
            method: 'POST',
            headers: { 'x-admin': '1' },
          }),
        )
      ).status,
    ).toBe(200);
    expect((await handler(new Request('http://localhost/sec/me'))).status).toBe(401);
    expect((await handler(new Request('http://localhost/sec/masked'))).status).toBe(404);
  });
});
