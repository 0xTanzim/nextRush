import { describe, expect, it } from 'vitest';
import { Service, createContainer, createToken, type OnInit } from '../index.js';

describe('self-providing default factory tokens and global lazySingletons', () => {
  it('auto-registers createToken(desc, { useFactory }) defaults and lets explicit overrides win', () => {
    let defaultCalls = 0;
    const FINANCE_DEPS = createToken<{ currency: string }>('finance:deps', {
      useFactory: () => {
        defaultCalls++;
        return { currency: 'USD' };
      },
      lazy: true,
    });

    @Service()
    class FinanceService {
      static readonly inject = [FINANCE_DEPS] as const;
      constructor(readonly deps: { currency: string }) {}
    }

    const c1 = createContainer();
    c1.register(FinanceService, { useClass: FinanceService });
    const compiled1 = c1.compile();

    expect(defaultCalls).toBe(0);
    expect(compiled1.getSingleton(FinanceService).deps.currency).toBe('USD');
    expect(defaultCalls).toBe(1);
    expect(compiled1.getSingleton(FinanceService).deps.currency).toBe('USD');
    expect(defaultCalls).toBe(1);

    const c2 = createContainer();
    c2.register(FinanceService, { useClass: FinanceService });
    c2.register(FINANCE_DEPS, { useValue: { currency: 'BDT' } });
    const compiled2 = c2.compile();

    expect(compiled2.getSingleton(FinanceService).deps.currency).toBe('BDT');
    expect(defaultCalls).toBe(1);
  });

  it('supports compile({ lazySingletons: true }) for O(1) startup while keeping OnInit providers eager', async () => {
    let heavyCalls = 0;
    let initRuns = 0;

    @Service()
    class HeavyDomainService {
      readonly id = ++heavyCalls;
    }

    @Service()
    class BootValidator implements OnInit {
      onInit(): void {
        initRuns++;
      }
    }

    const container = createContainer();
    container.register(HeavyDomainService, { useClass: HeavyDomainService });
    container.register(BootValidator, { useClass: BootValidator });

    const compiled = container.compile({ lazySingletons: true });
    expect(heavyCalls).toBe(0);
    expect(compiled.isLazyOf(HeavyDomainService)).toBe(true);
    expect(compiled.isLazyOf(BootValidator)).toBe(false);

    await compiled.init();
    expect(initRuns).toBe(1);
    expect(heavyCalls).toBe(0);

    expect(compiled.getSingleton(HeavyDomainService).id).toBe(1);
    expect(heavyCalls).toBe(1);
  });
});
