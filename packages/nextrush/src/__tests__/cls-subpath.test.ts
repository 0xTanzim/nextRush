import { describe, expect, it } from 'vitest';
import {
  CLS_STORE,
  ClsContextNotActiveError,
  ClsError,
  ClsModule,
  ClsUnsupportedRuntimeError,
  clsMiddleware,
  createClsStore,
} from '../cls.js';
import { describeMissingClsPeerError } from '../cls-peer-guard.js';

describe('nextrush/cls subpath', () => {
  it('re-exports the full @nextrush/cls API cleanly', async () => {
    expect(CLS_STORE).toBeDefined();
    expect(ClsModule).toBeDefined();
    expect(typeof clsMiddleware).toBe('function');
    expect(typeof createClsStore).toBe('function');
    expect(ClsError).toBeDefined();
    expect(ClsContextNotActiveError).toBeDefined();
    expect(ClsUnsupportedRuntimeError).toBeDefined();

    const store = createClsStore<{ reqId: string }>();
    await store.run({ reqId: 'r-1' }, async () => {
      await Promise.resolve();
      expect(store.get('reqId')).toBe('r-1');
    });
  });

  it('surfaces an actionable install error when @nextrush/cls is absent', () => {
    const missingMsg = describeMissingClsPeerError(
      new Error("Cannot find package '@nextrush/cls' imported from ..."),
    );
    expect(missingMsg).toContain('pnpm add @nextrush/cls');

    expect(describeMissingClsPeerError(new Error('unrelated error'))).toBeNull();
  });
});
