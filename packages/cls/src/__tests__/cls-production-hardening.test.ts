import { describe, expect, it } from 'vitest';
import { ClsContextNotActiveError, ClsError, clsMiddleware, createClsStore } from '../index.js';
import type { ClsStore } from '../index.js';

type AnyRecord = Record<PropertyKey, unknown>;

describe('@nextrush/cls production hardening', () => {
  it('enforces the dynamic-store contract inside and outside an active context', () => {
    const store = createClsStore<AnyRecord>();

    expect(store.isActive()).toBe(false);
    expect(store.get('tenant')).toBeUndefined();
    expect(store.has('tenant')).toBe(false);
    expect(store.all()).toBeUndefined();
    expect(store.current()).toBeUndefined();

    const inactiveGetOrThrow = (() => {
      try {
        store.getOrThrow('tenant');
      } catch (err) {
        return err;
      }
      throw new Error('expected inactive getOrThrow to throw');
    })();
    expect(inactiveGetOrThrow).toBeInstanceOf(ClsContextNotActiveError);
    expect((inactiveGetOrThrow as ClsContextNotActiveError).code).toBe('CLS_CONTEXT_NOT_ACTIVE');
    expect(() => {
      store.set('tenant', 'x');
    }).toThrow(ClsContextNotActiveError);

    const accessor = store.accessor('tenant');
    expect(accessor.get()).toBeUndefined();
    expect(accessor.has()).toBe(false);
    expect(() => accessor.getOrThrow()).toThrow(ClsContextNotActiveError);
    expect(() => {
      accessor.set('x');
    }).toThrow(ClsContextNotActiveError);

    const result = store.run({ tenant: 'a' }, () => {
      expect(store.isActive()).toBe(true);
      expect(store.get('tenant')).toBe('a');
      expect(store.get('absent')).toBeUndefined();
      expect(store.has('tenant')).toBe(true);
      expect(store.has('absent')).toBe(false);
      expect(store.all()).toEqual({ tenant: 'a' });
      expect(store.current()?.get('tenant')).toBe('a');

      const missing = (() => {
        try {
          store.getOrThrow('absent');
        } catch (err) {
          return err;
        }
        throw new Error('expected missing key to throw');
      })();
      expect(missing).toBeInstanceOf(ClsError);
      expect((missing as ClsError).code).toBe('CLS_KEY_NOT_FOUND');

      accessor.set('b');
      expect(accessor.get()).toBe('b');
      expect(accessor.has()).toBe(true);
      expect(accessor.getOrThrow()).toBe('b');

      store.run({ tenant: 'inner' }, () => {
        expect(store.get('tenant')).toBe('inner');
      });
      expect(store.get('tenant')).toBe('b');
      return 'done';
    });

    expect(result).toBe('done');
  });

  it('isolates prototype, symbol, and hostile keys in the dynamic store', () => {
    const store = createClsStore<AnyRecord>();
    const symbol = Symbol('symbol-key');
    const initial = JSON.parse('{"__proto__":{"polluted":true}}') as AnyRecord;
    initial[symbol] = 'symbol-value';

    const snapshot = store.run(initial, () => ({
      proto: store.get('__proto__'),
      symbol: store.get(symbol),
      hasProto: store.has('__proto__'),
      all: store.all(),
    }));

    expect(snapshot.proto).toEqual({ polluted: true });
    expect(snapshot.symbol).toBe('symbol-value');
    expect(snapshot.hasProto).toBe(true);
    expect(Reflect.get(snapshot.all ?? {}, '__proto__')).toEqual({ polluted: true });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('supports slotted stores for one to five declared keys, empty runs, and overflow', () => {
    for (const size of [1, 2, 3, 4, 5]) {
      const keys = Array.from({ length: size }, (_, index) => `k${String(index)}`);
      const store = createClsStore<AnyRecord>({ keys });
      const initial: AnyRecord = {};
      for (const key of keys) initial[key] = `value-${key}`;

      expect(store.run(initial, () => keys.map((key) => store.get(key)))).toEqual(
        keys.map((key) => `value-${key}`),
      );
      expect(store.run({}, () => keys.map((key) => store.get(key)))).toEqual(
        keys.map(() => undefined),
      );

      const overflowSymbol = Symbol('overflow-symbol');
      const withOverflow: AnyRecord = { ...initial, extra: 'overflow' };
      withOverflow[overflowSymbol] = 'overflow-symbol-value';
      const overflow = store.run(withOverflow, () => ({
        extra: store.get('extra'),
        hasExtra: store.has('extra'),
        symbol: store.get(overflowSymbol),
        all: store.all(),
      }));
      expect(overflow.extra).toBe('overflow');
      expect(overflow.hasExtra).toBe(true);
      expect(overflow.symbol).toBe('overflow-symbol-value');
      expect(overflow.all).toMatchObject({ ...initial, extra: 'overflow' });
    }
  });

  it('exposes slotted accessors for declared and overflow keys with inactive fallbacks', () => {
    const store = createClsStore<AnyRecord>({ keys: ['a', 'b'] });
    const declared = store.accessor('a');
    const overflow = store.accessor('extra');
    const symbol = Symbol('symbol-accessor');
    const symbolAccessor = store.accessor(symbol);

    expect(store.isActive()).toBe(false);
    expect(declared.get()).toBeUndefined();
    expect(declared.has()).toBe(false);
    expect(overflow.get()).toBeUndefined();
    expect(overflow.has()).toBe(false);
    expect(symbolAccessor.get()).toBeUndefined();
    expect(() => symbolAccessor.getOrThrow()).toThrow(ClsContextNotActiveError);

    const untouched = store.run({}, () => ({
      declaredGet: declared.get(),
      declaredHas: declared.has(),
    }));
    expect(untouched).toEqual({ declaredGet: undefined, declaredHas: false });

    const active = store.run({ a: 'A' }, () => {
      expect(declared.get()).toBe('A');
      expect(declared.has()).toBe(true);
      expect(overflow.get()).toBeUndefined();
      expect(overflow.has()).toBe(false);

      const missing = (() => {
        try {
          overflow.getOrThrow();
        } catch (err) {
          return err;
        }
        throw new Error('expected overflow miss to throw');
      })();
      expect(missing).toBeInstanceOf(ClsError);
      expect((missing as ClsError).code).toBe('CLS_KEY_NOT_FOUND');

      overflow.set('E');
      symbolAccessor.set('S');
      expect(overflow.get()).toBe('E');
      expect(overflow.has()).toBe(true);
      expect(overflow.getOrThrow()).toBe('E');
      expect(symbolAccessor.get()).toBe('S');
      declared.set('A2');
      return store.all();
    });

    expect(active).toMatchObject({ a: 'A2', extra: 'E' });
    expect(active?.[symbol]).toBe('S');
  });

  it('selects every clsMiddleware variant for a real store', () => {
    const store = createClsStore<{ tenant: string; skip?: boolean }>();

    const empty = clsMiddleware(store);
    expect(empty({}, () => store.isActive())).toBe(true);

    const emptySkip = clsMiddleware(store, undefined, {
      skip: (ctx: { skip?: boolean }) => ctx.skip === true,
    });
    expect(emptySkip({ skip: true }, () => store.isActive())).toBe(false);
    expect(emptySkip({ skip: false }, () => store.isActive())).toBe(true);

    const withSetup = clsMiddleware(store, (ctx: { tenant: string }) => ({ tenant: ctx.tenant }));
    expect(withSetup({ tenant: 'x' }, () => store.get('tenant'))).toBe('x');

    const withSetupAndSkip = clsMiddleware(
      store,
      (ctx: { tenant: string; skip?: boolean }) => ({ tenant: ctx.tenant }),
      { skip: (ctx: { tenant: string; skip?: boolean }) => ctx.skip === true },
    );
    expect(withSetupAndSkip({ tenant: 'y', skip: true }, () => store.isActive())).toBe(false);
    expect(withSetupAndSkip({ tenant: 'y', skip: false }, () => store.get('tenant'))).toBe('y');
  });

  it('falls back to store.run for foreign stores without internal ops', () => {
    const seen: unknown[] = [];
    const foreign = {
      run<R>(initial: Partial<AnyRecord>, fn: () => R): R {
        seen.push(initial);
        return fn();
      },
    } as unknown as ClsStore;

    clsMiddleware(foreign)({}, () => undefined);
    clsMiddleware<AnyRecord, { tenant: string }>(foreign, (ctx) => ({ tenant: ctx.tenant }))(
      { tenant: 'foreign' },
      () => undefined,
    );
    const skip = clsMiddleware<AnyRecord, { skip: boolean }>(foreign, undefined, {
      skip: (ctx) => ctx.skip,
    });
    skip({ skip: true }, () => undefined);
    skip({ skip: false }, () => undefined);

    expect(seen).toEqual([{}, { tenant: 'foreign' }, {}]);
  });

  it('supports slotted middleware with and without internal ops', () => {
    const store = createClsStore<{ tenant: string }>();
    const slotted = clsMiddleware.slotted(store, (ctx: { tenant: string }, scope) => {
      scope.set('tenant', ctx.tenant);
    });
    expect(slotted({ tenant: 'slotted' }, () => store.get('tenant'))).toBe('slotted');

    const slottedSkip = clsMiddleware.slotted(
      store,
      (ctx: { tenant: string; skip?: boolean }, scope) => {
        scope.set('tenant', ctx.tenant);
      },
      { skip: (ctx: { tenant: string; skip?: boolean }) => ctx.skip === true },
    );
    expect(slottedSkip({ tenant: 'z', skip: true }, () => store.isActive())).toBe(false);
    expect(slottedSkip({ tenant: 'z', skip: false }, () => store.get('tenant'))).toBe('z');

    const seen: unknown[] = [];
    const foreign = {
      run<R>(initial: Partial<AnyRecord>, fn: () => R): R {
        seen.push(initial);
        return fn();
      },
    } as unknown as ClsStore;
    const foreignSlotted = clsMiddleware.slotted(foreign, (_ctx: unknown, scope) => {
      scope.set('tenant', 'foreign');
    });
    foreignSlotted({}, () => undefined);
    const foreignSkip = clsMiddleware.slotted(
      foreign,
      (_ctx: { skip?: boolean }, scope) => {
        scope.set('tenant', 'foreign');
      },
      { skip: (ctx: { skip?: boolean }) => ctx.skip === true },
    );
    foreignSkip({ skip: true }, () => undefined);
    foreignSkip({ skip: false }, () => undefined);
    expect(seen).toEqual([{ tenant: 'foreign' }, { tenant: 'foreign' }]);
  });

  it('isolates fifty concurrent jittered flows and restores after nested rejection', async () => {
    const store = createClsStore<AnyRecord>();
    const tenant = store.accessor('tenant');

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        store.run({ tenant: `t${String(index)}`, seq: index }, async () => {
          await new Promise((resolve) => setTimeout(resolve, (index * 7) % 11));
          await Promise.resolve();
          tenant.set(`t${String(index)}-updated`);
          await new Promise((resolve) => setTimeout(resolve, (index * 3) % 5));
          return { tenant: tenant.get(), seq: store.get('seq') };
        }),
      ),
    );

    results.forEach((result, index) => {
      expect(result.tenant).toBe(`t${String(index)}-updated`);
      expect(result.seq).toBe(index);
    });

    const outer = store.run({ tenant: 'outer', seq: 1 }, async () => {
      await expect(
        store.run({ tenant: 'inner', seq: 2 }, async () => {
          store.set('tenant', 'inner-mutated');
          throw new Error('inner');
        }),
      ).rejects.toThrow('inner');
      return { tenant: store.get('tenant'), seq: store.get('seq') };
    });

    await expect(outer).resolves.toEqual({ tenant: 'outer', seq: 1 });
  });
});
