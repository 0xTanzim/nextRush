import { describe, expect, it } from 'vitest';
import {
  DI_TOKEN,
  DIError,
  Service,
  createContainer,
  createToken,
  unwrapToken,
  type TokenCarrier,
} from '../index.js';

describe('DI_TOKEN carrier protocol', () => {
  it('unwraps carriers across register, isRegistered, resolve, resolveAsync, resolveAll, and static inject', async () => {
    const sym = createToken<{ readonly token: string }>('AUTH_TOKEN_CFG');
    const carrier: { readonly token: string } & TokenCarrier<{ readonly token: string }> = {
      token: 'secret-value-not-a-di-token',
      [DI_TOKEN]: sym,
    };

    @Service()
    class Consumer {
      static readonly inject = [carrier] as const;
      constructor(readonly cfg: { readonly token: string }) {}
    }

    const c = createContainer();
    c.register(carrier, { useValue: carrier });
    c.register(Consumer, { useClass: Consumer });

    expect(c.isRegistered(carrier)).toBe(true);
    expect(c.resolve(carrier)).toBe(carrier);
    expect(await c.resolveAsync(carrier)).toBe(carrier);
    expect(c.resolveAll(carrier)).toEqual([carrier]);
    expect(c.resolve(Consumer).cfg.token).toBe('secret-value-not-a-di-token');
    expect(unwrapToken(carrier)).toBe(sym);
  });

  it('rejects malformed [DI_TOKEN] values with DI_INVALID_TOKEN and handles null safely', () => {
    const badCarrier = { [DI_TOKEN]: 12345 } as unknown as TokenCarrier;
    expect(() => unwrapToken(badCarrier)).toThrow(DIError);
    expect(unwrapToken(null as unknown as string)).toBeNull();
  });

  it('preserves request-scoped memoization when resolving a carrier through a compiled container', () => {
    const sym = createToken<{ id: number }>('REQ_CARRIER');
    const carrier: TokenCarrier<{ id: number }> = { [DI_TOKEN]: sym };
    let count = 0;

    const c = createContainer();
    c.register(carrier, { useFactory: () => ({ id: ++count }) }, { scope: 'request' });
    const compiled = c.compile();
    const scope = compiled.createRequestScope();
    const first = compiled.resolveInRequest(unwrapToken(carrier), scope);
    const second = compiled.resolveInRequest(unwrapToken(carrier), scope);
    expect(first).toBe(second);
    expect(first.id).toBe(1);
  });
});
