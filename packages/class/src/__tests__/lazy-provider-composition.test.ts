import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { Repository, Service, createToken } from '@nextrush/di';
import { Controller, Get, Module, registerModule } from '../index.js';

describe('lazy singleton providers during registerModule composition', () => {
  it('composes app and serves non-DB routes without executing lazy DB_CLIENT factory', async () => {
    const DB_CLIENT = createToken<{ queryUsers: () => string[] }>('DB_CLIENT');
    const env: { databaseUrl?: string } = {};
    let dbFactoryCalls = 0;

    @Module({
      providers: [
        {
          provide: DB_CLIENT,
          lazy: true,
          useFactory: () => {
            dbFactoryCalls++;
            if (!env.databaseUrl) {
              throw new Error('DATABASE_URL environment variable is required');
            }
            return { queryUsers: () => ['ada', 'grace'] };
          },
        },
      ],
      exports: [DB_CLIENT],
    })
    class CoreModule {}

    @Repository()
    class UsersRepo {
      static readonly inject = [DB_CLIENT] as const;
      constructor(private readonly db: { queryUsers: () => string[] }) {}
      list(): string[] {
        return this.db.queryUsers();
      }
    }

    @Service()
    class UsersService {
      static readonly inject = [UsersRepo] as const;
      constructor(private readonly repo: UsersRepo) {}
      list(): string[] {
        return this.repo.list();
      }
    }

    @Controller('/users')
    class UsersController {
      static readonly inject = [UsersService] as const;
      constructor(private readonly users: UsersService) {}
      @Get('/')
      list() {
        return { users: this.users.list() };
      }
    }

    @Controller('/health')
    class HealthController {
      @Get('/')
      check() {
        return { status: 'ok' };
      }
    }

    @Module({
      imports: [CoreModule],
      controllers: [UsersController, HealthController],
      providers: [UsersService, UsersRepo],
    })
    class AppModule {}

    const app = createApp({ router: createRouter() });
    registerModule(app, AppModule, { prefix: '/api' });

    expect(dbFactoryCalls).toBe(0);

    const handler = toFetchHandler(app);
    const healthRes = await handler(new Request('http://localhost/api/health'));
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: 'ok' });
    expect(dbFactoryCalls).toBe(0);

    env.databaseUrl = 'postgres://localhost/test';
    const usersRes1 = await handler(new Request('http://localhost/api/users'));
    expect(usersRes1.status).toBe(200);
    expect(await usersRes1.json()).toEqual({ users: ['ada', 'grace'] });
    expect(dbFactoryCalls).toBe(1);

    const usersRes2 = await handler(new Request('http://localhost/api/users'));
    expect(usersRes2.status).toBe(200);
    expect(dbFactoryCalls).toBe(1);
  });
});
