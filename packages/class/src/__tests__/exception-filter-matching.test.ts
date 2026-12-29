import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { Context, TelemetryObserver } from '@nextrush/types';
import {
  Catch,
  ClassError,
  Controller,
  Get,
  UseFilter,
  defineController,
  registerControllers,
  type AppLike,
  type ExceptionFilter,
  type RouteContext,
} from '../index.js';

class AdmissionDeniedError extends Error {
  constructor(message = 'admission denied') {
    super(message);
    this.name = 'AdmissionDeniedError';
  }
}

class AdmissionSubError extends AdmissionDeniedError {
  constructor(message = 'admission sub denied') {
    super(message);
    this.name = 'AdmissionSubError';
  }
}

class NotFoundDomainError extends Error {
  constructor(message = 'not found') {
    super(message);
    this.name = 'NotFoundDomainError';
  }
}

class UnauthorizedDomainError extends Error {
  constructor(message = 'unauthorized') {
    super(message);
    this.name = 'UnauthorizedDomainError';
  }
}

function createDispatchApp(telemetryObserver?: TelemetryObserver, sampled = true): AppLike & {
  dispatch(method: string, path: string): Promise<{ status: number; body: unknown; threw?: unknown }>;
} {
  const router = createRouter();
  return {
    router,
    ...(telemetryObserver !== undefined ? { telemetryObserver } : {}),
    get(path, ...handlers) {
      router.get(path, ...handlers);
      return this;
    },
    post(path, ...handlers) {
      router.post(path, ...handlers);
      return this;
    },
    put(path, ...handlers) {
      router.put(path, ...handlers);
      return this;
    },
    patch(path, ...handlers) {
      router.patch(path, ...handlers);
      return this;
    },
    delete(path, ...handlers) {
      router.delete(path, ...handlers);
      return this;
    },
    options(path, ...handlers) {
      router.options(path, ...handlers);
      return this;
    },
    head(path, ...handlers) {
      router.head(path, ...handlers);
      return this;
    },
    all(path, ...handlers) {
      router.all(path, ...handlers);
      return this;
    },
    async dispatch(method, path) {
      let body: unknown;
      const ctx = {
        method,
        path,
        status: 200,
        responded: false,
        params: {},
        query: {},
        headers: {},
        state: {},
        set() {},
        get() {
          return undefined;
        },
        json(payload: unknown, code?: number) {
          if (code !== undefined) ctx.status = code;
          (ctx as { responded: boolean }).responded = true;
          body = payload;
        },
        send(payload: unknown, code?: number) {
          if (code !== undefined) ctx.status = code;
          (ctx as { responded: boolean }).responded = true;
          body = payload;
        },
        ...(telemetryObserver !== undefined
          ? {
              [TELEMETRY_CARRIER_KEY]: {
                observer: telemetryObserver,
                token: { traceCtx: { sampled } },
              },
            }
          : {}),
      } as unknown as Context;
      try {
        await router.routes()(ctx, async () => undefined);
        return { status: ctx.status, body };
      } catch (err) {
        return { status: ctx.status, body, threw: err };
      }
    },
  };
}

function createRecordingObserver(): { observer: TelemetryObserver; stages: string[] } {
  const stages: string[] = [];
  const observer: TelemetryObserver = {
    onRequestStart: () => ({ sampled: true }),
    onRequestEnd: () => {},
    onStageStart(_token, stage, name) {
      const label = `${stage}:${name}`;
      stages.push(label);
      return label;
    },
    onStageEnd() {},
  };
  return { observer, stages };
}

describe('ExceptionFilter object-literal scoping and dispatch parity', () => {
  it('scopes an object-literal filter with catches so unrelated errors are never swallowed', async () => {
    const admissionFilter: ExceptionFilter<AdmissionDeniedError> = {
      catches: [AdmissionDeniedError],
      catch(err, ctx) {
        return ctx.json({ code: 'ADMISSION_DENIED', message: err.message }, 403);
      },
    };

    const notFoundFilter: ExceptionFilter<NotFoundDomainError> = {
      catches: [NotFoundDomainError],
      catch(err, ctx) {
        return ctx.json({ code: 'NOT_FOUND', message: err.message }, 404);
      },
    };

    @Controller('/scoped-literal')
    @UseFilter(admissionFilter, notFoundFilter)
    class ScopedLiteralController {
      @Get('/admission')
      admission() {
        throw new AdmissionDeniedError('blocked org');
      }

      @Get('/admission-sub')
      admissionSub() {
        throw new AdmissionSubError('blocked sub org');
      }

      @Get('/not-found')
      notFound() {
        throw new NotFoundDomainError('missing item');
      }

      @Get('/unauthorized')
      unauthorized() {
        throw new UnauthorizedDomainError('bad token');
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [ScopedLiteralController]);

    const rAdmission = await app.dispatch('GET', '/scoped-literal/admission');
    expect(rAdmission.status).toBe(403);
    expect(rAdmission.body).toEqual({ code: 'ADMISSION_DENIED', message: 'blocked org' });

    const rSub = await app.dispatch('GET', '/scoped-literal/admission-sub');
    expect(rSub.status).toBe(403);
    expect(rSub.body).toEqual({ code: 'ADMISSION_DENIED', message: 'blocked sub org' });

    const rNotFound = await app.dispatch('GET', '/scoped-literal/not-found');
    expect(rNotFound.status).toBe(404);
    expect(rNotFound.body).toEqual({ code: 'NOT_FOUND', message: 'missing item' });

    const rUnauth = await app.dispatch('GET', '/scoped-literal/unauthorized');
    expect(rUnauth.threw).toBeInstanceOf(UnauthorizedDomainError);
  });

  it('snapshots object-literal catches at compile time so later array mutations have no effect', async () => {
    const mutableTypes = [AdmissionDeniedError];
    const filter: ExceptionFilter = {
      catches: mutableTypes,
      catch(_err, ctx) {
        return ctx.json({ matched: true }, 403);
      },
    };

    @Controller('/immutable-catches')
    @UseFilter(filter)
    class ImmutableCatchesController {
      @Get('/not-found')
      notFound() {
        throw new NotFoundDomainError('should escape');
      }

      @Get('/admission')
      admission() {
        throw new AdmissionDeniedError('should match');
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [ImmutableCatchesController]);

    mutableTypes.push(NotFoundDomainError);
    mutableTypes.shift();

    const rNotFound = await app.dispatch('GET', '/immutable-catches/not-found');
    expect(rNotFound.threw).toBeInstanceOf(NotFoundDomainError);

    const rAdmission = await app.dispatch('GET', '/immutable-catches/admission');
    expect(rAdmission.status).toBe(403);
    expect(rAdmission.body).toEqual({ matched: true });
  });

  it('treats explicit catches: [] as a catch-all fallback, matching @Catch()', async () => {
    const typedFilter: ExceptionFilter<NotFoundDomainError> = {
      catches: [NotFoundDomainError],
      catch(_err, ctx) {
        return ctx.json({ by: 'typed' }, 404);
      },
    };

    const explicitCatchAll: ExceptionFilter = {
      catches: [],
      catch(_err, ctx) {
        return ctx.json({ by: 'explicit-catch-all' }, 500);
      },
    };

    class Ctrl {
      notFound() {
        throw new NotFoundDomainError('missing');
      }
      other() {
        throw new UnauthorizedDomainError('other');
      }
    }

    defineController({
      target: Ctrl,
      prefix: '/explicit-all',
      filters: [explicitCatchAll, typedFilter],
      routes: [
        { method: 'GET', path: '/not-found', handler: 'notFound' },
        { method: 'GET', path: '/other', handler: 'other' },
      ],
    });

    const app = createDispatchApp();
    registerControllers(app, [Ctrl]);

    const rNotFound = await app.dispatch('GET', '/explicit-all/not-found');
    expect(rNotFound.status).toBe(404);
    expect(rNotFound.body).toEqual({ by: 'typed' });

    const rOther = await app.dispatch('GET', '/explicit-all/other');
    expect(rOther.status).toBe(500);
    expect(rOther.body).toEqual({ by: 'explicit-catch-all' });
  });

  it('preserves @Catch class-instance scoping and lets instance catches override when provided', async () => {
    @Catch(NotFoundDomainError)
    class NotFoundFilter implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ by: 'instance-decorator' }, 404);
      }
    }

    @Catch(NotFoundDomainError)
    class OverriddenFilter implements ExceptionFilter {
      catches = [UnauthorizedDomainError] as const;
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ by: 'instance-catches-override' }, 401);
      }
    }

    @Controller('/instance-filters')
    class InstanceFiltersController {
      @Get('/decorated-match')
      @UseFilter(new NotFoundFilter())
      decoratedMatch() {
        throw new NotFoundDomainError('missing');
      }

      @Get('/decorated-miss')
      @UseFilter(new NotFoundFilter())
      decoratedMiss() {
        throw new AdmissionDeniedError('unrelated');
      }

      @Get('/override-match')
      @UseFilter(new OverriddenFilter())
      overrideMatch() {
        throw new UnauthorizedDomainError('unauth');
      }

      @Get('/override-miss')
      @UseFilter(new OverriddenFilter())
      overrideMiss() {
        throw new NotFoundDomainError('should not match');
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [InstanceFiltersController]);

    const rMatch = await app.dispatch('GET', '/instance-filters/decorated-match');
    expect(rMatch.status).toBe(404);
    expect(rMatch.body).toEqual({ by: 'instance-decorator' });

    const rMiss = await app.dispatch('GET', '/instance-filters/decorated-miss');
    expect(rMiss.threw).toBeInstanceOf(AdmissionDeniedError);

    const rOverrideMatch = await app.dispatch('GET', '/instance-filters/override-match');
    expect(rOverrideMatch.status).toBe(401);
    expect(rOverrideMatch.body).toEqual({ by: 'instance-catches-override' });

    const rOverrideMiss = await app.dispatch('GET', '/instance-filters/override-miss');
    expect(rOverrideMiss.threw).toBeInstanceOf(NotFoundDomainError);
  });

  it('rejects invalid catches declarations at compile time with ClassError', () => {
    const nonArrayFilter = {
      catches: NotFoundDomainError as unknown as readonly (new (...args: never[]) => Error)[],
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ bad: true }, 500);
      },
    };

    const nonCtorEntryFilter = {
      catches: [NotFoundDomainError, 'NotAnError' as unknown as new (...args: never[]) => Error],
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ bad: true }, 500);
      },
    };

    @Controller('/bad-non-array')
    @UseFilter(nonArrayFilter)
    class BadNonArrayCtrl {
      @Get('/')
      run() {
        return { ok: true };
      }
    }

    @Controller('/bad-entry')
    @UseFilter(nonCtorEntryFilter)
    class BadEntryCtrl {
      @Get('/')
      run() {
        return { ok: true };
      }
    }

    expect(() => registerControllers(createDispatchApp(), [BadNonArrayCtrl])).toThrow(ClassError);
    try {
      registerControllers(createDispatchApp(), [BadNonArrayCtrl]);
    } catch (err) {
      expect((err as ClassError).code).toBe('CLASS_INVALID_FILTER_CATCHES');
      expect((err as ClassError).fix).toContain('catches');
    }

    expect(() => registerControllers(createDispatchApp(), [BadEntryCtrl])).toThrow(ClassError);
    try {
      registerControllers(createDispatchApp(), [BadEntryCtrl]);
    } catch (err) {
      expect((err as ClassError).code).toBe('CLASS_INVALID_FILTER_CATCHES');
      expect((err as ClassError).fix).toContain('catches');
    }
  });

  it('supports null-prototype object-literal filters with catches without crashing on constructor lookup', async () => {
    const nullProtoFilter = Object.assign(Object.create(null) as object, {
      catches: [NotFoundDomainError],
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ nullProto: true }, 404);
      },
    }) as ExceptionFilter;

    @Controller('/null-proto')
    @UseFilter(nullProtoFilter)
    class NullProtoController {
      @Get('/hit')
      hit() {
        throw new NotFoundDomainError('hit');
      }
      @Get('/miss')
      miss() {
        throw new AdmissionDeniedError('miss');
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [NullProtoController]);

    const rHit = await app.dispatch('GET', '/null-proto/hit');
    expect(rHit.status).toBe(404);
    expect(rHit.body).toEqual({ nullProto: true });

    const rMiss = await app.dispatch('GET', '/null-proto/miss');
    expect(rMiss.threw).toBeInstanceOf(AdmissionDeniedError);
  });

  it('keeps bare object-literal filters backwards-compatible as catch-all fallback', async () => {
    const bareFallback: ExceptionFilter = {
      catch(err, ctx) {
        return ctx.json({ fallback: (err as Error).message }, 500);
      },
    };

    const typedLiteral: ExceptionFilter<NotFoundDomainError> = {
      catches: [NotFoundDomainError],
      catch(err, ctx) {
        return ctx.json({ typed: err.message }, 404);
      },
    };

    @Controller('/bare-fallback')
    @UseFilter(bareFallback, typedLiteral)
    class BareFallbackController {
      @Get('/typed')
      typed() {
        throw new NotFoundDomainError('missing');
      }

      @Get('/other')
      other() {
        throw new Error('unexpected');
      }
    }

    const app = createDispatchApp();
    registerControllers(app, [BareFallbackController]);

    const rTyped = await app.dispatch('GET', '/bare-fallback/typed');
    expect(rTyped.status).toBe(404);
    expect(rTyped.body).toEqual({ typed: 'missing' });

    const rOther = await app.dispatch('GET', '/bare-fallback/other');
    expect(rOther.status).toBe(500);
    expect(rOther.body).toEqual({ fallback: 'unexpected' });
  });

  it('dispatches typed-first identically with telemetry off, sampled on, and unsampled on when a catch-all precedes typed filters', async () => {
    const order: string[] = [];

    const earlyCatchAll: ExceptionFilter = {
      catch(_err, ctx) {
        order.push('catch-all');
        return ctx.json({ winner: 'catch-all' }, 500);
      },
    };

    const passThroughTyped: ExceptionFilter<NotFoundDomainError> = {
      catches: [NotFoundDomainError],
      catch() {
        order.push('pass-through-typed');
        return undefined;
      },
    };

    const laterTypedLiteral: ExceptionFilter<AdmissionDeniedError> = {
      catches: [AdmissionDeniedError],
      catch(_err, ctx) {
        order.push('typed-literal');
        return ctx.json({ winner: 'typed-literal' }, 403);
      },
    };

    @Catch(UnauthorizedDomainError)
    class LaterTypedClass implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext) {
        order.push('typed-class');
        return ctx.json({ winner: 'typed-class' }, 401);
      }
    }

    @Controller('/dispatch-parity')
    @UseFilter(earlyCatchAll, passThroughTyped, laterTypedLiteral, LaterTypedClass)
    class DispatchParityController {
      @Get('/literal')
      literal() {
        throw new AdmissionDeniedError('denied');
      }

      @Get('/class')
      cls() {
        throw new UnauthorizedDomainError('unauth');
      }

      @Get('/fallthrough')
      fallthrough() {
        throw new NotFoundDomainError('missing');
      }
    }

    const plainApp = createDispatchApp();
    registerControllers(plainApp, [DispatchParityController]);

    const { observer: sampledObs, stages } = createRecordingObserver();
    const sampledApp = createDispatchApp(sampledObs, true);
    registerControllers(sampledApp, [DispatchParityController]);

    const { observer: unsampledObs } = createRecordingObserver();
    const unsampledApp = createDispatchApp(unsampledObs, false);
    registerControllers(unsampledApp, [DispatchParityController]);

    for (const [path, expectedStatus, expectedBody, expectedOrder] of [
      ['/dispatch-parity/literal', 403, { winner: 'typed-literal' }, ['typed-literal']],
      ['/dispatch-parity/class', 401, { winner: 'typed-class' }, ['typed-class']],
      [
        '/dispatch-parity/fallthrough',
        500,
        { winner: 'catch-all' },
        ['pass-through-typed', 'catch-all'],
      ],
    ] as const) {
      order.length = 0;
      const plainRes = await plainApp.dispatch('GET', path);
      const plainOrder = [...order];

      order.length = 0;
      const sampledRes = await sampledApp.dispatch('GET', path);
      const sampledOrder = [...order];

      order.length = 0;
      const unsampledRes = await unsampledApp.dispatch('GET', path);
      const unsampledOrder = [...order];

      expect(plainRes.status).toBe(expectedStatus);
      expect(plainRes.body).toEqual(expectedBody);
      expect(plainOrder).toEqual(expectedOrder);

      expect(sampledRes.status).toBe(plainRes.status);
      expect(sampledRes.body).toEqual(plainRes.body);
      expect(sampledOrder).toEqual(plainOrder);

      expect(unsampledRes.status).toBe(plainRes.status);
      expect(unsampledRes.body).toEqual(plainRes.body);
      expect(unsampledOrder).toEqual(plainOrder);
    }

    expect(stages.some((s) => s.startsWith('class.filter:'))).toBe(true);
  });
});
