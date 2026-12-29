import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { describe, expect, it } from 'vitest';
import { Controller, Get, Module, registerModule } from '../index.js';

describe('@Controller object form and createApp() AppLike assignability', () => {
  it('registers routes when @Controller receives an object with { path }', async () => {
    @Controller({ path: '/health' })
    class HealthController {
      @Get()
      check(): { ok: boolean } {
        return { ok: true };
      }
    }

    @Module({ controllers: [HealthController] })
    class HealthModule {}

    const app = createApp({ router: createRouter() });
    registerModule(app, HealthModule);
    await app.ready();

    const res = await toFetchHandler(app)(new Request('http://localhost/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('defaults @Controller({}) path to empty prefix', async () => {
    @Controller({})
    class RootController {
      @Get('/ping')
      ping(): string {
        return 'pong';
      }
    }

    @Module({ controllers: [RootController] })
    class RootModule {}

    const app = createApp({ router: createRouter() });
    registerModule(app, RootModule);
    await app.ready();

    const res = await toFetchHandler(app)(new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('pong');
  });

  it('rejects non-string and null @Controller({ path }) with CLASS_INVALID_DECORATOR_TARGET', () => {
    for (const badPath of [123, null]) {
      expect(() => {
        @Controller({ path: badPath as unknown as string })
        class BadController {
          @Get()
          index(): string {
            return 'bad';
          }
        }
        return BadController;
      }).toThrow(expect.objectContaining({ code: 'CLASS_INVALID_DECORATOR_TARGET' }));
    }
  });
});
