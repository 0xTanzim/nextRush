import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHmacKeyCache } from '../encoding.js';
import { isStandardSchema } from '../schema.js';
import { createRetryableLazy } from '../thenable.js';

describe('createHmacKeyCache LRU eviction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('promotes accessed keys so hot rotating secrets are never evicted ahead of colder keys', async () => {
    const spy = vi.spyOn(crypto.subtle, 'importKey');
    const cache = createHmacKeyCache(3, 'SHA-256');

    const k1 = await cache.getOrImport('secret-1');
    await cache.getOrImport('secret-2');
    await cache.getOrImport('secret-3');
    expect(spy).toHaveBeenCalledTimes(3);

    const k1Hit = await cache.getOrImport('secret-1');
    expect(k1Hit).toBe(k1);
    expect(spy).toHaveBeenCalledTimes(3);

    await cache.getOrImport('secret-4');
    expect(spy).toHaveBeenCalledTimes(4);

    const k1After = await cache.getOrImport('secret-1');
    expect(k1After).toBe(k1);
    expect(spy).toHaveBeenCalledTimes(4);

    await cache.getOrImport('secret-2');
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it('clears rejected import promises so transient crypto failures do not poison the cache', async () => {
    const spy = vi
      .spyOn(crypto.subtle, 'importKey')
      .mockRejectedValueOnce(new Error('transient crypto error'));
    const cache = createHmacKeyCache(4, 'SHA-256');

    await expect(cache.getOrImport('secret-retry')).rejects.toThrow('transient crypto error');

    spy.mockRestore();
    const recovered = await cache.getOrImport('secret-retry');
    expect(recovered).toBeDefined();
    expect(recovered.type).toBe('secret');
  });
});

describe('createRetryableLazy', () => {
  it('retries after a transient rejection, coalesces concurrent callers, and caches resolved values synchronously', async () => {
    let attempts = 0;
    const loader = createRetryableLazy(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient load failure');
      }
      return { ok: true, attempts };
    });

    await expect(loader()).rejects.toThrow('transient load failure');

    const [a, b] = await Promise.all([loader(), loader()]);
    expect(a).toBe(b);
    expect(a).toEqual({ ok: true, attempts: 2 });
    expect(attempts).toBe(2);

    expect(loader()).toBe(a);
  });

  it('keeps persistent loader failures deterministic and clears pending state after each rejection', async () => {
    const failure = new Error('persistent load failure');
    let attempts = 0;
    const loader = createRetryableLazy(async () => {
      attempts += 1;
      throw failure;
    });

    const [first, second] = await Promise.allSettled([loader(), loader()]);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('rejected');
    if (first.status !== 'rejected' || second.status !== 'rejected') return;
    expect(first.reason).toBe(failure);
    expect(second.reason).toBe(failure);
    expect(attempts).toBe(1);

    await expect(loader()).rejects.toBe(failure);
    expect(attempts).toBe(2);
  });
});

describe('isStandardSchema', () => {
  it('accepts both plain object and callable function Standard Schemas', () => {
    const objSchema = {
      '~standard': { version: 1, vendor: 'test', validate: (v: unknown) => ({ value: v }) },
    };
    const fnSchema = Object.assign(() => ({}), {
      '~standard': { version: 1, vendor: 'test', validate: (v: unknown) => ({ value: v }) },
    });

    expect(isStandardSchema(objSchema)).toBe(true);
    expect(isStandardSchema(fnSchema)).toBe(true);
    expect(isStandardSchema(null)).toBe(false);
    expect(isStandardSchema(undefined)).toBe(false);
    expect(isStandardSchema({})).toBe(false);
    expect(isStandardSchema({ '~standard': {} })).toBe(false);
  });

  it('fails closed without throwing when inspecting hostile getters or Proxy traps', () => {
    const hostileStandard = {};
    Object.defineProperty(hostileStandard, '~standard', {
      get() {
        throw new Error('hostile ~standard getter');
      },
    });
    expect(isStandardSchema(hostileStandard)).toBe(false);

    let validateGetterCalled = false;
    const hostileValidate = { '~standard': {} };
    Object.defineProperty(hostileValidate['~standard'], 'validate', {
      get() {
        validateGetterCalled = true;
        throw new Error('hostile validate getter');
      },
    });
    expect(isStandardSchema(hostileValidate)).toBe(false);
    expect(validateGetterCalled).toBe(false);
  });
});
