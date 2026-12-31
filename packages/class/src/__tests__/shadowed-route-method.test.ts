import { describe, expect, it } from 'vitest';
import { createContainer } from '@nextrush/di';
import { Controller, Get, Module, Service, registerModule, type AppLike } from '../index.js';
import { ClassError } from '../errors.js';

function createMockApp(): AppLike {
  return {
    container: createContainer(),
    get: () => undefined,
  };
}

describe('route method shadowed by injected instance property', () => {
  it('throws CLASS_METHOD_SHADOWED instead of CLASS_MISSING_ROUTE_METHOD on singleton controllers', () => {
    @Service()
    class LifeService {
      ping() {
        return 'ok';
      }
    }

    @Controller('/v')
    class ShadowedController {
      static readonly inject = [LifeService] as const;
      constructor(lifeService: LifeService) {
        Object.defineProperty(this, 'life', {
          value: lifeService,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }

      @Get('/life')
      life() {
        return { ok: true };
      }
    }

    @Module({
      controllers: [ShadowedController],
      providers: [LifeService],
    })
    class ShadowedModule {}

    let caught: unknown;
    try {
      registerModule(createMockApp(), ShadowedModule);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ClassError);
    expect((caught as ClassError).code).toBe('CLASS_METHOD_SHADOWED');
    expect((caught as ClassError).message).toContain('shadowed by instance property');
    expect((caught as ClassError).message).toContain('"life"');
    expect((caught as ClassError).fix).toBeTruthy();
  });
});
