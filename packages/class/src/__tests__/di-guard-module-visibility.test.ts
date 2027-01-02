import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { ForbiddenError, toErrorEnvelope } from '@nextrush/errors';
import { ModuleVisibilityError, Repository, Service } from '@nextrush/di';
import {
  Controller,
  Get,
  Module,
  UseGuard,
  registerModule,
  type CanActivate,
  type GuardContext,
} from '../index.js';

describe('DI-injected CanActivate guards and module visibility', () => {
  it('resolves async DI class guards with static readonly inject against same-module and exported providers', async () => {
    @Repository()
    class PlatformAdminRepo {
      async isActiveAdmin(userId: string): Promise<boolean> {
        return userId === 'super-1';
      }
    }

    @Service()
    class PlatformAdminGuard implements CanActivate {
      static readonly inject = [PlatformAdminRepo] as const;

      constructor(private readonly repo: PlatformAdminRepo) {}

      async canActivate(ctx: GuardContext): Promise<boolean> {
        const userId = ctx.get('x-user-id');
        if (!userId || !(await this.repo.isActiveAdmin(userId))) {
          throw new ForbiddenError('Platform Super Admin access required.');
        }
        return true;
      }
    }

    @Controller('/platform')
    @UseGuard(PlatformAdminGuard)
    class PlatformController {
      @Get('/overview')
      overview() {
        return { ok: true };
      }
    }

    @Module({
      controllers: [PlatformController],
      providers: [PlatformAdminRepo],
    })
    class PlatformModule {}

    const app = createApp({ router: createRouter() });
    app.use(async (ctx, next) => {
      try {
        await next();
      } catch (err) {
        if (err instanceof ForbiddenError) {
          ctx.json(toErrorEnvelope(err), err.status);
          return;
        }
        throw err;
      }
    });
    registerModule(app, PlatformModule, { prefix: '/api' });

    const handler = toFetchHandler(app);

    const denied = await handler(new Request('http://localhost/api/platform/overview', {
      headers: { 'x-user-id': 'regular-user' },
    }));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Platform Super Admin access required.',
    });

    const allowed = await handler(new Request('http://localhost/api/platform/overview', {
      headers: { 'x-user-id': 'super-1' },
    }));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ ok: true });
  });

  it('enforces ModuleVisibilityError when an auto-registered @UseGuard class injects a private provider from another module', () => {
    @Service()
    class SecretVaultService {
      readSecret(): string {
        return 'top-secret';
      }
    }

    @Module({
      providers: [SecretVaultService],
    })
    class SecretsModule {}

    @Service()
    class SmugglingGuard implements CanActivate {
      static readonly inject = [SecretVaultService] as const;

      constructor(private readonly vault: SecretVaultService) {}

      canActivate(): boolean {
        return this.vault.readSecret().length > 0;
      }
    }

    @Controller('/orders')
    @UseGuard(SmugglingGuard)
    class OrdersController {
      @Get('/')
      list() {
        return { items: [] };
      }
    }

    @Module({
      imports: [SecretsModule],
      controllers: [OrdersController],
    })
    class OrdersModule {}

    const app = createApp({ router: createRouter() });
    expect(() => registerModule(app, OrdersModule)).toThrow(ModuleVisibilityError);
  });
});
