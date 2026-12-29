import { appFetch } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { Controller, Get, Module, UseInterceptor, registerModule } from '../index';
import type { Interceptor } from '../index';

let attempts = 0;

const retryOnce: Interceptor = {
  async intercept(_ctx, next) {
    try {
      return await next();
    } catch {
      return next();
    }
  },
};

const wrapResult: Interceptor = {
  async intercept(_ctx, next) {
    const res = (await next()) as Record<string, unknown>;
    return { ...res, wrapped: true };
  },
};

const passThrough: Interceptor = {
  async intercept(_ctx, next) {
    return next();
  },
};

@Controller('/retry')
class RetryController {
  @Get('/flaky')
  @UseInterceptor(retryOnce, wrapResult, passThrough)
  flaky() {
    attempts++;
    if (attempts === 1) throw new Error('first attempt fails');
    return { attempts };
  }
}

@Module({ controllers: [RetryController] })
class RetryModule {}

describe('class pipeline — interceptor retry next() (real-world case)', () => {
  it('a retrying outer interceptor re-enters the full downstream chain (wrap applied)', async () => {
    attempts = 0;
    const app = createApp({ router: createRouter() });
    registerModule(app, RetryModule);
    await app.ready();

    const res = await appFetch(app, new Request('http://127.0.0.1/retry/flaky'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ attempts: 2, wrapped: true });
    await app.close();
  });
});
