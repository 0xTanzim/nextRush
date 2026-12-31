import { describe, expect, it } from 'vitest';
import { Controller, createContainer, Get, Module, registerModule, Service } from '@nextrush/class';
import { createTestModule } from '@nextrush/testing';
import { defineConfig, DI_TOKEN, env } from '../index';
import { ConfigModule, provideConfig } from '../class';
import { createTestConfig } from '../testing';

describe('@nextrush/config/class and /testing — Stage-3 safe DI tokens, ConfigModule, and overrides', () => {
  it('injects typed config slices via static readonly inject, provideConfig, ConfigModule.forRoot, and createTestModule overrides', async () => {
    const dbConfig = defineConfig(
      {
        URL: env.url({ secret: true }),
        POOL_SIZE: env.int({ default: 10 }),
      },
      {
        prefix: 'DB_',
        from: { DB_URL: 'postgres://prod:secret@db.prod/app', DB_POOL_SIZE: '25' },
      }
    );

    const jwtConfig = defineConfig(
      {
        SECRET: env.secret({ minLength: 16 }),
      },
      {
        prefix: 'JWT_',
        from: { JWT_SECRET: 'prod-jwt-secret-key-999' },
      }
    );

    @Service()
    class ConfigConsumerService {
      static readonly inject = [dbConfig, jwtConfig] as const;
      readonly db: typeof dbConfig;
      readonly jwt: typeof jwtConfig;

      constructor(db: typeof dbConfig, jwt: typeof jwtConfig) {
        this.db = db;
        this.jwt = jwt;
      }

      summary() {
        return { poolSize: this.db.POOL_SIZE, hasJwt: this.jwt.SECRET.length >= 16 };
      }
    }

    @Controller('/info')
    class InfoController {
      static readonly inject = [ConfigConsumerService] as const;
      private readonly svc: ConfigConsumerService;

      constructor(svc: ConfigConsumerService) {
        this.svc = svc;
      }

      @Get('/')
      getInfo() {
        return this.svc.summary();
      }
    }

    const providers = provideConfig(dbConfig, jwtConfig);
    expect(providers).toHaveLength(2);
    expect(providers[0]?.provide).toBe(dbConfig[DI_TOKEN]);
    expect(providers[1]?.provide).toBe(jwtConfig[DI_TOKEN]);

    const c = createContainer();
    c.register(dbConfig, { useValue: dbConfig });
    expect(c.isRegistered(dbConfig)).toBe(true);
    expect(c.resolve(dbConfig)).toBe(dbConfig);

    const live = await createTestModule({
      providers: [...providers, ConfigConsumerService],
      controllers: [InfoController],
    }).compile();
    const res1 = await live.request<{ poolSize: number; hasJwt: boolean }>('GET', '/info');
    expect(res1.status).toBe(200);
    expect(res1.body).toEqual({ poolSize: 25, hasJwt: true });
    await live.close();

    const overrideDb = createTestConfig(
      { URL: env.url({ secret: true }), POOL_SIZE: env.int({ default: 2 }) },
      { URL: 'postgres://test:pw@localhost/test' }
    );
    const overridden = await createTestModule({
      providers: [...providers, ConfigConsumerService],
      controllers: [InfoController],
    })
      .override(dbConfig)
      .useValue(overrideDb)
      .compile();
    const res2 = await overridden.request<{ poolSize: number; hasJwt: boolean }>('GET', '/info');
    expect(res2.status).toBe(200);
    expect(res2.body).toEqual({ poolSize: 2, hasJwt: true });
    await overridden.close();

    @Module({
      imports: [ConfigModule.forRoot([dbConfig, jwtConfig])],
      providers: [ConfigConsumerService],
      controllers: [InfoController],
    })
    class AppModule {}

    const routes: { method: string; path: string }[] = [];
    const host = {
      route(method: string, path: string) {
        routes.push({ method, path });
      },
    };
    const reg = registerModule(host as never, AppModule);
    await reg.init();
    const resolvedSvc = reg.compiled.getSingleton(ConfigConsumerService);
    expect(resolvedSvc.summary()).toEqual({ poolSize: 25, hasJwt: true });
    expect(routes).toEqual([{ method: 'GET', path: '/info' }]);
    await reg.shutdown();
  });

  it('injects a config object with a key named "token" without colliding with { token, optional } descriptor', async () => {
    const authTokenConfig = defineConfig(
      { token: env.secret({ minLength: 8 }) },
      { from: { token: 'super_secret_token_value' } }
    );

    @Service()
    class TokenConsumer {
      static readonly inject = [authTokenConfig] as const;
      readonly cfg: typeof authTokenConfig;
      constructor(cfg: typeof authTokenConfig) {
        this.cfg = cfg;
      }
      hasToken() {
        return this.cfg.token === 'super_secret_token_value';
      }
    }

    const ref = await createTestModule({
      providers: [...provideConfig(authTokenConfig), TokenConsumer],
    }).compile();
    expect(ref.get(TokenConsumer).hasToken()).toBe(true);
    await ref.close();
  });
});
