import { appFetch } from '../_test-fetch';
import { describe, expect, it } from 'vitest';
import { ObserveModule, type SpanExportRecord } from '@nextrush/observe';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { Service } from '@nextrush/di';
import { ClassError, Controller, Get, Module, registerModule, registerModuleAsync } from '@nextrush/class';

@Service()
class ExcludedService {
  ping(): string {
    return 'excluded';
  }
}

@Service()
class IncludedService {
  pong(): string {
    return 'included';
  }
}

describe('RFC-056 v3.1 Class ObserveModule.forRootAsync({ inject }) & traceServices.exclude', () => {
  it('supports ObserveModule.forRootAsync({ inject, useFactory }) and respects traceServices.exclude', async () => {
    const spans: SpanExportRecord[] = [];
    const CONFIG_TOKEN = Symbol('OBS_CONFIG');

    @Controller('/diag')
    class DiagController {
      static readonly inject = [ExcludedService, IncludedService] as const;
      private readonly excluded: ExcludedService;
      private readonly included: IncludedService;

      constructor(excluded: ExcludedService, included: IncludedService) {
        this.excluded = excluded;
        this.included = included;
      }

      @Get('/run')
      run() {
        return {
          a: this.excluded.ping(),
          b: this.included.pong(),
        };
      }
    }

    @Module({
      providers: [
        {
          provide: CONFIG_TOKEN,
          useValue: { serviceName: 'async-di-svc' },
        },
      ],
      exports: [CONFIG_TOKEN],
    })
    class ConfigModule {}

    @Module({
      imports: [
        ConfigModule,
        ObserveModule.forRootAsync({
          inject: [CONFIG_TOKEN],
          useFactory: (cfg: { readonly serviceName: string }) => ({
            service: cfg.serviceName,
            sample: 1,
            endpoints: false,
            traceServices: { exclude: [ExcludedService] },
            sinks: [{ onSpan: (s) => spans.push(s) }],
          }),
        }) as never,
      ],
      controllers: [DiagController],
      providers: [ExcludedService, IncludedService],
    })
    class AppModule {}

    const app = createApp({ router: createRouter() });
    await registerModuleAsync(app, AppModule);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/diag/run'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ a: 'excluded', b: 'included' });
    await app.close();

    expect(spans.some((s) => s.name === 'IncludedService.pong')).toBe(true);
    expect(spans.some((s) => s.name === 'ExcludedService.ping')).toBe(false);
  });

  it('rejects ObserveModule.forRootAsync({ inject }) under sync registerModule with an actionable fix', () => {
    @Module({
      imports: [
        ObserveModule.forRootAsync({
          inject: [Symbol('CFG')],
          useFactory: () => ({ service: 'sync-misuse', endpoints: false, sample: 1 }),
        }) as never,
      ],
    })
    class BadAppModule {}

    const app = createApp({ router: createRouter() });
    expect(() => registerModule(app, BadAppModule)).toThrow(ClassError);
    try {
      registerModule(app, BadAppModule);
    } catch (err) {
      expect(err).toBeInstanceOf(ClassError);
      expect((err as ClassError).code).toBe('CLASS_OBSERVE_ASYNC_REQUIRES_ASYNC_REGISTER');
      expect((err as ClassError).fix).toMatch(/registerModuleAsync/);
    }
  });
});
