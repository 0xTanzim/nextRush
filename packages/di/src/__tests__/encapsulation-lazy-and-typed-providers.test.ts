import { describe, expect, it } from 'vitest';
import {
  createContainer,
  createToken,
  DI_TOKEN,
  InvalidProviderError,
  ModuleVisibilityError,
  normalizeProviderInput,
  provideClass,
  provideFactory,
  provideValue,
  type ModuleVisibilityNode,
  type OnInit,
} from '../index.js';

describe('DI strict encapsulation, lazySingletons + OnInit, default tokens, and typed builders', () => {
  it('keeps OnInit singletons and their transitive dependencies eager under lazySingletons: true while keeping unrelated singletons lazy', async () => {
    let depCount = 0;
    let initCalled = false;
    let unrelatedCount = 0;

    const DEP = createToken<string>('dep');
    const UNRELATED = createToken<string>('unrelated');

    class BootService implements OnInit {
      static readonly inject = [DEP] as const;
      readonly value: string;
      constructor(dep: string) {
        this.value = dep;
      }
      onInit(): void {
        initCalled = true;
      }
    }

    const c = createContainer();
    c.register(DEP, {
      useFactory: () => {
        depCount++;
        return 'eager-dep';
      },
    });
    c.register(UNRELATED, {
      useFactory: () => {
        unrelatedCount++;
        return 'lazy-val';
      },
    });
    c.register(BootService, { useClass: BootService });

    const compiled = c.compile({ lazySingletons: true });
    await compiled.init();

    expect(depCount).toBe(1);
    expect(initCalled).toBe(true);
    expect(unrelatedCount).toBe(0);
    expect(compiled.isLazyOf(BootService)).toBe(false);
    expect(compiled.isLazyOf(DEP)).toBe(false);
    expect(compiled.isLazyOf(UNRELATED)).toBe(true);
    expect(compiled.getSingleton(UNRELATED)).toBe('lazy-val');
    expect(unrelatedCount).toBe(1);
  });

  it('rejects OnInit service depending on an explicit lazy: true provider and rejects sync lazy factory returning a Promise', () => {
    const EXPLICIT_LAZY = createToken<string>('explicit-lazy');
    class BadBoot implements OnInit {
      static readonly inject = [EXPLICIT_LAZY] as const;
      readonly dep: string;
      constructor(dep: string) {
        this.dep = dep;
      }
      onInit(): void {}
    }

    const c1 = createContainer();
    c1.register(EXPLICIT_LAZY, { useFactory: () => 'x' }, { lazy: true });
    c1.register(BadBoot, { useClass: BadBoot });
    expect(() => c1.compile()).toThrow(InvalidProviderError);

    const PROMISE_TOK = createToken<string>('promise-tok');
    const c2 = createContainer();
    c2.register(
      PROMISE_TOK,
      { useFactory: () => Promise.resolve('nope') as unknown as string },
      { lazy: true },
    );
    const compiled = c2.compile();
    expect(() => compiled.getSingleton(PROMISE_TOK)).toThrow(/DI_ASYNC_FACTORY_NOT_BOOTSTRAPPED|Promise/i);
  });

  it('enforces module visibility on default-provider factories, appPipelineConsumers, module pipelineConsumers, overrides, and transitive exportedModules', () => {
    class SecretService {}
    class GuardLeakingSecret {
      static readonly inject = [SecretService] as const;
      readonly s: SecretService;
      constructor(s: SecretService) {
        this.s = s;
      }
    }

    const modA: ModuleVisibilityNode = {
      name: 'ModA',
      providers: [SecretService],
      exports: [],
    };
    const modRoot: ModuleVisibilityNode = {
      name: 'RootMod',
      imports: [modA],
    };

    const c1 = createContainer();
    c1.register(SecretService, { useClass: SecretService });
    c1.register(GuardLeakingSecret, { useClass: GuardLeakingSecret });
    expect(() =>
      c1.compile({
        modules: [modRoot],
        appPipelineConsumers: [GuardLeakingSecret],
      }),
    ).toThrow(ModuleVisibilityError);

    const LEAK_TOKEN = createToken<SecretService>('leak-default', {
      inject: [SecretService],
      useFactory: (s) => s,
    });
    class ConsumerInModB {
      static readonly inject = [LEAK_TOKEN] as const;
      readonly s: SecretService;
      constructor(s: SecretService) {
        this.s = s;
      }
    }
    const modB: ModuleVisibilityNode = {
      name: 'ModB',
      providers: [ConsumerInModB],
    };
    const c2 = createContainer();
    c2.register(SecretService, { useClass: SecretService });
    c2.register(ConsumerInModB, { useClass: ConsumerInModB });
    expect(() => c2.compile({ modules: [{ name: 'App', imports: [modA, modB] }] })).toThrow(
      ModuleVisibilityError,
    );

    const DEFAULT_CFG = createToken<string>('default-cfg', { useValue: 'dev' });
    class FeatureSvc {
      static readonly inject = [DEFAULT_CFG] as const;
      readonly cfg: string;
      constructor(cfg: string) {
        this.cfg = cfg;
      }
    }
    const featureMod: ModuleVisibilityNode = {
      name: 'FeatureMod',
      providers: [FeatureSvc],
    };
    const c3 = createContainer();
    c3.register(FeatureSvc, { useClass: FeatureSvc });
    c3.register(DEFAULT_CFG, { useValue: 'prod' });
    const compiled3 = c3.compile({
      modules: [{ name: 'Root', imports: [featureMod] }],
      overrideTokens: [DEFAULT_CFG],
    });
    expect(compiled3.getSingleton(FeatureSvc).cfg).toBe('prod');

    class LeafSvc {}
    class WrapperConsumer {
      static readonly inject = [LeafSvc] as const;
      readonly leaf: LeafSvc;
      constructor(leaf: LeafSvc) {
        this.leaf = leaf;
      }
    }
    const leafMod: ModuleVisibilityNode = {
      name: 'LeafMod',
      providers: [LeafSvc],
      exports: [LeafSvc],
    };
    const wrapperMod: ModuleVisibilityNode = {
      name: 'WrapperMod',
      imports: [leafMod],
      exportedModules: [leafMod],
    };
    const consumerMod: ModuleVisibilityNode = {
      name: 'ConsumerMod',
      imports: [wrapperMod],
      providers: [WrapperConsumer],
    };
    const c4 = createContainer();
    c4.register(LeafSvc, { useClass: LeafSvc });
    c4.register(WrapperConsumer, { useClass: WrapperConsumer });
    const compiled4 = c4.compile({ modules: [consumerMod] });
    expect(compiled4.getSingleton(WrapperConsumer).leaf).toBeInstanceOf(LeafSvc);
  });

  it('supports default-provider tokens in uncompiled Container + bootstrap(), validates tokens/providers upfront, accepts TokenCarrier on CompiledContainer, and provides typed builders', async () => {
    expect(() => createToken('bad-default', {} as never)).toThrow(InvalidProviderError);

    const cBad = createContainer();
    expect(() => cBad.register(undefined as never, { useValue: 1 })).toThrow(/DI_INVALID_TOKEN|token/i);

    const ASYNC_DEFAULT = createToken<number>('async-default', {
      useFactory: async () => 99,
    });
    class UsesDefault {
      static readonly inject = [ASYNC_DEFAULT] as const;
      readonly n: number;
      constructor(n: number) {
        this.n = n;
      }
    }

    const c = createContainer();
    c.register(UsesDefault, { useClass: UsesDefault });
    expect(c.isRegistered(ASYNC_DEFAULT)).toBe(true);
    await c.bootstrap();
    expect(c.resolve(UsesDefault).n).toBe(99);

    const PORT = createToken<number>('port');
    const URL_TOK = createToken<string>('url');
    const portProv = provideValue(PORT, 8080);
    const urlProv = provideFactory(URL_TOK, [PORT] as const, (p) => `http://localhost:${String(p)}`);
    const clsProv = provideClass(UsesDefault, UsesDefault);

    expect(portProv.provide).toBe(PORT);
    expect(urlProv.inject).toEqual([PORT]);
    expect(clsProv.useClass).toBe(UsesDefault);

    const carrier = { [DI_TOKEN]: URL_TOK } as const;
    const c2 = createContainer();
    c2.register(portProv.provide, { useValue: portProv.useValue });
    c2.register(urlProv.provide, { useFactory: urlProv.useFactory, inject: urlProv.inject });
    const compiled = c2.compile();
    expect(compiled.has(carrier)).toBe(true);
    expect(compiled.getSingleton(carrier)).toBe('http://localhost:8080');
    expect(compiled.isLazyOf(carrier)).toBe(false);
  });

  it('normalizes class, value, factory, and optioned provider inputs while rejecting invalid shapes', () => {
    class Svc {}
    const TOK = createToken<string>('tok');

    expect(normalizeProviderInput(Svc)).toEqual({ provide: Svc, provider: { useClass: Svc } });
    expect(normalizeProviderInput({ provide: TOK, useValue: 'v' })).toEqual({
      provide: TOK,
      provider: { useValue: 'v' },
    });
    expect(
      normalizeProviderInput({ provide: TOK, useClass: Svc, scope: 'request', multi: true, lazy: true }),
    ).toEqual({
      provide: TOK,
      provider: { useClass: Svc },
      options: { scope: 'request', multi: true, lazy: true },
    });
    expect(
      normalizeProviderInput({ provide: TOK, useFactory: () => 'ok', inject: [Svc] }),
    ).toMatchObject({
      provide: TOK,
      provider: { inject: [Svc] },
    });

    expect(() => normalizeProviderInput(null)).toThrow(InvalidProviderError);
    expect(() => normalizeProviderInput(42)).toThrow(InvalidProviderError);
    expect(() =>
      normalizeProviderInput({ provide: TOK, provider: { useValue: 'nested' } }),
    ).toThrow(/nested/);
    expect(() => normalizeProviderInput({ provide: TOK })).toThrow(/exactly one/);
    expect(() =>
      normalizeProviderInput({ provide: TOK, useValue: 'a', useClass: Svc }),
    ).toThrow(/exactly one/);
  });
});
