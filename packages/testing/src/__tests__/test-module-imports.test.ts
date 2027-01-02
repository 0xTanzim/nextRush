import { Controller, Get, Injectable, Module, ModuleVisibilityError } from '@nextrush/class';
import { describe, expect, it } from 'vitest';
import { createTestModule } from '../index.js';

describe('createTestModule() imports support', () => {
  it('resolves imported module providers and controllers and honors .override() precedence', async () => {
    @Injectable()
    class DbService {
      query() {
        return 'real-db';
      }
    }

    @Module({
      providers: [DbService],
      exports: [DbService],
    })
    class DatabaseModule {}

    @Controller('/orders')
    class OrdersController {
      static readonly inject = [DbService] as const;
      constructor(private readonly db: DbService) {}

      @Get('/')
      list() {
        return { source: this.db.query() };
      }
    }

    @Module({
      imports: [DatabaseModule],
      controllers: [OrdersController],
    })
    class OrdersModule {}

    const ref = await createTestModule({
      imports: [OrdersModule],
    } as never)
      .override(DbService)
      .useValue({ query: () => 'fake-db' })
      .compile();

    try {
      const res = await ref.request('GET', '/orders');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ source: 'fake-db' });
    } finally {
      await ref.close();
    }
  });

  it('rejects invalid or cyclic imports fail-fast', async () => {
    await expect(
      createTestModule({
        imports: [null as never],
      }).compile()
    ).rejects.toThrow();

    class NotAModule {}
    await expect(
      createTestModule({
        imports: [NotAModule],
      }).compile()
    ).rejects.toThrow(/not decorated with @Module/i);

    const TOKEN_A = Symbol('A');
    const TOKEN_B = Symbol('B');

    @Module({
      providers: [
        { provide: TOKEN_A, useFactory: (b: unknown) => b, inject: [TOKEN_B] },
        { provide: TOKEN_B, useFactory: (a: unknown) => a, inject: [TOKEN_A] },
      ],
    })
    class CyclicModule {}

    await expect(
      createTestModule({
        imports: [CyclicModule],
      }).compile()
    ).rejects.toThrow();
  });

  it('preserves lazy: true providers from imported modules during compile()', async () => {
    const LAZY_DB = Symbol('LAZY_DB');
    let factoryCalls = 0;

    @Module({
      providers: [
        {
          provide: LAZY_DB,
          lazy: true,
          useFactory: () => {
            factoryCalls++;
            return { ready: true };
          },
        },
      ],
      exports: [LAZY_DB],
    })
    class LazyDbModule {}

    @Controller('/ping')
    class PingController {
      @Get('/')
      ping() {
        return { ok: true };
      }
    }

    const ref = await createTestModule({
      imports: [LazyDbModule],
      controllers: [PingController],
    }).compile();

    try {
      expect(factoryCalls).toBe(0);
      const res = await ref.request('GET', '/ping');
      expect(res.status).toBe(200);
      expect(factoryCalls).toBe(0);
      expect(ref.get<{ ready: boolean }>(LAZY_DB)).toEqual({ ready: true });
      expect(factoryCalls).toBe(1);
    } finally {
      await ref.close();
    }
  });

  it('enforces ModuleVisibilityError when an imported module injects an unexported provider', async () => {
    @Injectable()
    class PrivateSecretService {
      read() {
        return 'secret';
      }
    }

    @Module({
      providers: [PrivateSecretService],
    })
    class SecretModule {}

    @Controller('/leak')
    class LeakController {
      static readonly inject = [PrivateSecretService] as const;
      constructor(private readonly secret: PrivateSecretService) {}

      @Get('/')
      leak() {
        return { value: this.secret.read() };
      }
    }

    @Module({
      imports: [SecretModule],
      controllers: [LeakController],
    })
    class LeakModule {}

    await expect(
      createTestModule({
        imports: [LeakModule],
      }).compile(),
    ).rejects.toThrow(ModuleVisibilityError);
  });
});
