import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClsUnsupportedRuntimeError,
  clsMiddleware,
  createClsStore,
  isClsSupported,
} from '../index.js';
import * as edgeCls from '../edge.js';

describe('@nextrush/cls M0.2 edge isolation & BIT-07 single-key fast path', () => {
  it('declares workerd and edge-light conditional exports in package.json', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'),
    ) as {
      exports: {
        '.': {
          workerd?: { import?: string; types?: string };
          'edge-light'?: { import?: string; types?: string };
        };
      };
    };

    expect(pkg.exports['.'].workerd).toEqual({
      'nextrush-source': './src/edge.ts',
      types: './dist/edge.d.ts',
      import: './dist/edge.js',
    });
    expect(pkg.exports['.']['edge-light']).toEqual({
      'nextrush-source': './src/edge.ts',
      types: './dist/edge.d.ts',
      import: './dist/edge.js',
    });
  });

  it('edge entry reports isClsSupported() === false and throws ClsUnsupportedRuntimeError without storage', () => {
    expect(isClsSupported()).toBe(true);
    expect(edgeCls.isClsSupported()).toBe(false);
    expect(() => edgeCls.createClsStore()).toThrowError(ClsUnsupportedRuntimeError);
    expect(() => edgeCls.ClsModule.forRoot()).toThrowError(ClsUnsupportedRuntimeError);
  });

  it('edge entry still works when an explicit custom AsyncStorageLike is provided', () => {
    let active: unknown;
    const customStorage = {
      getStore: () => active,
      run<R>(store: unknown, fn: () => R): R {
        const prev = active;
        active = store;
        try {
          return fn();
        } finally {
          active = prev;
        }
      },
    };
    const store = edgeCls.createClsStore<{ activeSpan: string }>({
      keys: ['activeSpan'],
      storage: customStorage,
    });
    const out = store.run({ activeSpan: 'sp-1' }, () => store.getOrThrow('activeSpan'));
    expect(out).toBe('sp-1');
  });

  it('optimizes single-key slotted store while preserving all semantics and concurrency isolation', async () => {
    const store = createClsStore<{ activeSpan: string }>({ keys: ['activeSpan'] });
    const spanAcc = store.accessor('activeSpan');

    expect(store.isActive()).toBe(false);
    expect(spanAcc.has()).toBe(false);

    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        store.run({ activeSpan: `span-${i}` }, async () => {
          await new Promise((r) => setTimeout(r, (40 - i) % 9));
          expect(spanAcc.get()).toBe(`span-${i}`);
          expect(spanAcc.has()).toBe(true);
          spanAcc.set(`span-${i}-updated`);
          return store.all();
        }),
      ),
    );

    for (let i = 0; i < 40; i++) {
      expect(results[i]).toEqual({ activeSpan: `span-${i}-updated` });
    }

    const mw = clsMiddleware.slotted<{ activeSpan: string }, { span: string }>(
      store,
      (ctx, scope) => scope.set('activeSpan', ctx.span),
    );
    let observed: string | undefined;
    await mw({ span: 'mw-span' }, async () => {
      observed = store.get('activeSpan');
    });
    expect(observed).toBe('mw-span');
  });
});
