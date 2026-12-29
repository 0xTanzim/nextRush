import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry } from '@nextrush/telemetry';
import { describe, expect, it } from 'vitest';
import {
  Controller,
  Get,
  UseGuard,
  registerControllers,
  type GuardContext,
} from '@nextrush/class';

function makeGuard(outcome: unknown) {
  return class TestGuard {
    canActivate(_ctx: GuardContext): boolean | Promise<boolean> {
      return outcome as boolean;
    }
  };
}

class AllowGuard {
  canActivate(): boolean {
    return true;
  }
}

describe('class guards require strict boolean true', () => {
  const truthyNonBooleans: readonly [string, unknown][] = [
    ['number 1', 1],
    ['string yes', 'yes'],
    ['empty object', {}],
    ['empty array', []],
    ['function', () => true],
    ['Promise<1>', Promise.resolve(1)],
    ['Promise<"yes">', Promise.resolve('yes')],
    ['Promise<{}>', Promise.resolve({})],
  ];

  const falsyValues: readonly [string, unknown][] = [
    ['false', false],
    ['undefined', undefined],
    ['null', null],
    ['0', 0],
    ['empty string', ''],
    ['Promise<false>', Promise.resolve(false)],
  ];

  it('single guard denies all non-boolean truthy and falsy outcomes, allows only strict true', async () => {
    for (const [label, outcome] of [...truthyNonBooleans, ...falsyValues]) {
      @Controller('/single')
      @UseGuard(makeGuard(outcome))
      class SingleController {
        @Get('/test')
        handle() {
          return { secret: true };
        }
      }

      const app = createApp({ router: createRouter() });
      registerControllers(app, [SingleController]);
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/single/test'));
      expect(res.status, label).toBe(403);
    }

    @Controller('/single-ok')
    @UseGuard(AllowGuard)
    class OkController {
      @Get('/test')
      handle() {
        return { ok: true };
      }
    }
    const okApp = createApp({ router: createRouter() });
    registerControllers(okApp, [OkController]);
    await okApp.ready();
    const okRes = await appFetch(okApp, new Request('http://localhost/single-ok/test'));
    expect(okRes.status).toBe(200);
  });

  it('multi-guard denies non-boolean truthy outcomes in sync and async positions', async () => {
    for (const [label, outcome] of truthyNonBooleans) {
      @Controller('/multi')
      @UseGuard(AllowGuard, makeGuard(outcome))
      class MultiController {
        @Get('/test')
        handle() {
          return { secret: true };
        }
      }

      const app = createApp({ router: createRouter() });
      registerControllers(app, [MultiController]);
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/multi/test'));
      expect(res.status, label).toBe(403);
    }
  });

  it('telemetry-instrumented path also denies non-boolean truthy outcomes', async () => {
    for (const [label, outcome] of [['number 1', 1], ['Promise<"yes">', Promise.resolve('yes')]] as const) {
      @Controller('/obs')
      @UseGuard(makeGuard(outcome))
      class ObsController {
        @Get('/test')
        handle() {
          return { secret: true };
        }
      }

      const tel = createTelemetry({ serviceName: 'test' });
      const app = createApp({ router: createRouter() });
      registerControllers(app, [ObsController]);
      app.use(tel.middleware());
      await app.ready();
      const res = await appFetch(app, new Request('http://localhost/obs/test'));
      expect(res.status, label).toBe(403);
    }
  });
});
