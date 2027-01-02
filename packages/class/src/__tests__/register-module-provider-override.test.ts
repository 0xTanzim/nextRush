import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { createToken } from '@nextrush/di';
import { Controller, Get, Module, registerModule, registerModuleAsync } from '../index.js';

describe('registerModule options.providers override precedence', () => {
  it('lets options.providers override a token declared inside an imported module', async () => {
    const DB_CLIENT = createToken<{ source: string }>('DB_CLIENT');

    @Module({
      providers: [{ provide: DB_CLIENT, useValue: { source: 'real-db' } }],
      exports: [DB_CLIENT],
    })
    class CoreModule {}

    @Controller('/status')
    class StatusController {
      static readonly inject = [DB_CLIENT] as const;
      constructor(private readonly db: { source: string }) {}

      @Get('/')
      getStatus() {
        return { source: this.db.source };
      }
    }

    @Module({
      imports: [CoreModule],
      controllers: [StatusController],
    })
    class AppModule {}

    const syncApp = createApp({ router: createRouter() });
    registerModule(syncApp, AppModule, {
      providers: [{ provide: DB_CLIENT, useValue: { source: 'override-sync' } }],
    });
    const syncRes = await toFetchHandler(syncApp)(new Request('http://localhost/status'));
    expect(syncRes.status).toBe(200);
    expect(await syncRes.json()).toEqual({ source: 'override-sync' });

    const asyncApp = createApp({ router: createRouter() });
    await registerModuleAsync(asyncApp, AppModule, {
      providers: [{ provide: DB_CLIENT, useValue: { source: 'override-async' } }],
    });
    const asyncRes = await toFetchHandler(asyncApp)(new Request('http://localhost/status'));
    expect(asyncRes.status).toBe(200);
    expect(await asyncRes.json()).toEqual({ source: 'override-async' });
  });
});
