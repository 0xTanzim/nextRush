import { describe, expect, it } from 'vitest';
import {
  ClsContextNotActiveError,
  ClsError,
  ClsModule,
  ClsUnsupportedRuntimeError,
  clsMiddleware,
  createClsStore,
} from '../index.js';

interface ReqStore extends Record<string, unknown> {
  traceId: string;
  tenantId: string;
  userId?: string;
}

describe('@nextrush/cls — Zero-Bubbling Ambient Context Adversarial Suite', () => {
  it('restores outer store after nested run() shadowing (on return and throw) and enforces typed errors', () => {
    const store = createClsStore<ReqStore>();

    store.run({ traceId: 'outer', tenantId: 't0' }, () => {
      expect(store.isActive()).toBe(true);
      expect(store.has('traceId')).toBe(true);
      try {
        store.getOrThrow('userId');
        expect.unreachable('should throw');
      } catch (err) {
        expect(err).toBeInstanceOf(ClsError);
        expect(err).not.toBeInstanceOf(ClsContextNotActiveError);
        expect((err as ClsError).code).toBe('CLS_KEY_NOT_FOUND');
        expect((err as ClsError).message).toContain('"userId"');
        expect((err as ClsError).message).not.toContain('outside an active');
      }

      const inner = store.run({ traceId: 'inner', tenantId: 't1' }, () => {
        expect(store.get('traceId')).toBe('inner');
        return 'ok';
      });
      expect(inner).toBe('ok');
      expect(store.get('traceId')).toBe('outer');

      expect(() =>
        store.run({ traceId: 'boom', tenantId: 't2' }, () => {
          expect(store.get('traceId')).toBe('boom');
          throw new Error('inner-fail');
        }),
      ).toThrow('inner-fail');
      expect(store.get('traceId')).toBe('outer');
    });

    expect(store.isActive()).toBe(false);

    try {
      createClsStore({ storage: null });
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ClsUnsupportedRuntimeError);
      expect((err as ClsUnsupportedRuntimeError).code).toBe('CLS_UNSUPPORTED_RUNTIME');
    }

    const defaultMod = ClsModule.forRoot();
    expect(defaultMod.global).toBe(true);
    const defaultMw = clsMiddleware(store);
    const mwRes = defaultMw({}, () => store.isActive());
    expect(mwRes).toBe(true);
  });
});
