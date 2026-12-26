import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const AX_CAPTURE = Symbol.for('nextrush.ax.capture');
const TS_HOOKS_INSTALLED = Symbol.for('nextrush.dev.tsEntryHooksInstalled');
const TEST_SERVE = Symbol.for('nextrush.test.serve');

type TestGlobal = Record<symbol, unknown>;

describe('loadAppEntry concurrency isolation', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nextrush-entry-iso-'));
    Reflect.deleteProperty(globalThis, AX_CAPTURE);
    Reflect.deleteProperty(globalThis, TS_HOOKS_INSTALLED);
    Reflect.deleteProperty(globalThis, TEST_SERVE);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    Reflect.deleteProperty(globalThis, AX_CAPTURE);
    Reflect.deleteProperty(globalThis, TS_HOOKS_INSTALLED);
    Reflect.deleteProperty(globalThis, TEST_SERVE);
    vi.doUnmock('node:module');
    vi.resetModules();
  });

  function writeEntry(name: string, source: string): string {
    const file = join(dir, name);
    writeFileSync(file, source);
    return file;
  }

  it('isolates concurrent staggered imports without cross-contaminating captured apps or writing globalThis', async () => {
    const { getActiveAxCapture, loadAppEntry } = await import('../app-entry/load-app-entry.js');
    (globalThis as TestGlobal)[TEST_SERVE] = async (app: unknown) => {
      const capture = getActiveAxCapture();
      if (typeof capture === 'function') return capture(app);
      throw new Error('NO_ACTIVE_CAPTURE');
    };

    const entryA = writeEntry(
      'slow-a.mjs',
      `const serve = globalThis[Symbol.for('nextrush.test.serve')];
await new Promise((r) => setTimeout(r, 40));
export const app = { id: 'A' };
await serve(app);
`,
    );
    const entryB = writeEntry(
      'fast-b.mjs',
      `const serve = globalThis[Symbol.for('nextrush.test.serve')];
await new Promise((r) => setTimeout(r, 5));
export const app = { id: 'B' };
await serve(app);
`,
    );

    const [loadedA, loadedB] = await Promise.all([loadAppEntry(entryA), loadAppEntry(entryB)]);

    expect(loadedA.captured).toEqual({ id: 'A' });
    expect(loadedB.captured).toEqual({ id: 'B' });
    expect(getActiveAxCapture()).toBeUndefined();
    expect(Object.hasOwn(globalThis, AX_CAPTURE)).toBe(false);
  });

  it('supports explicit capture callbacks and isolates thrown imports', async () => {
    const { getActiveAxCapture, loadAppEntry } = await import('../app-entry/load-app-entry.js');
    const customStub = { close: () => Promise.resolve(), marker: 'custom' };
    const seen: unknown[] = [];
    let returnedFromServe: unknown;
    (globalThis as TestGlobal)[TEST_SERVE] = (app: unknown) => {
      const capture = getActiveAxCapture();
      if (typeof capture === 'function') {
        returnedFromServe = capture(app);
        return returnedFromServe;
      }
      throw new Error('NO_ACTIVE_CAPTURE');
    };

    const okEntry = writeEntry(
      'explicit.mjs',
      `const serve = globalThis[Symbol.for('nextrush.test.serve')];
export const app = { id: 'explicit' };
serve(app);
`,
    );
    const loaded = await loadAppEntry(okEntry, {
      capture: (target) => {
        seen.push(target);
        return customStub;
      },
    });
    expect(loaded.captured).toEqual({ id: 'explicit' });
    expect(seen).toEqual([{ id: 'explicit' }]);
    expect(returnedFromServe).toBe(customStub);

    const brokenEntry = writeEntry('broken-iso.mjs', `throw new Error('boom');\n`);
    await expect(loadAppEntry(brokenEntry)).rejects.toThrow('boom');
    expect(getActiveAxCapture()).toBeUndefined();
    expect(Object.hasOwn(globalThis, AX_CAPTURE)).toBe(false);
  });

  it('registers TypeScript loader hooks only once across concurrent imports', async () => {
    let registerCalls = 0;
    vi.resetModules();
    vi.doMock('node:module', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:module')>();
      await new Promise((r) => setTimeout(r, 20));
      return Object.assign({}, actual, {
        registerHooks: () => {
          registerCalls += 1;
        },
      });
    });

    const { loadAppEntry } = await import('../app-entry/load-app-entry.js');
    const entryA = writeEntry('one.ts', 'export const value: number = 1;\n');
    const entryB = writeEntry('two.ts', 'export const value: number = 2;\n');

    await Promise.all([loadAppEntry(entryA), loadAppEntry(entryB)]);

    expect(registerCalls).toBe(1);
    expect(Object.hasOwn(globalThis, TS_HOOKS_INSTALLED)).toBe(false);
  });

  it('clears the single-flight hooks promise after failure so concurrent waiters reject and subsequent imports retry cleanly', async () => {
    let registerCalls = 0;
    vi.resetModules();
    vi.doMock('node:module', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:module')>();
      await new Promise((r) => setTimeout(r, 20));
      return Object.assign({}, actual, {
        registerHooks: () => {
          registerCalls += 1;
          if (registerCalls === 1) {
            throw new Error('transient hook failure');
          }
        },
      });
    });

    const { loadAppEntry } = await import('../app-entry/load-app-entry.js');
    const entries = [
      writeEntry('retry-a.ts', 'export const ok = "a";\n'),
      writeEntry('retry-b.ts', 'export const ok = "b";\n'),
      writeEntry('retry-c.ts', 'export const ok = "c";\n'),
    ];

    const results = await Promise.allSettled(entries.map((entry) => loadAppEntry(entry)));
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') {
        expect(result.reason).toBeInstanceOf(Error);
        expect((result.reason as Error).message).toBe('transient hook failure');
      }
    }
    expect(registerCalls).toBe(1);

    const loaded = await loadAppEntry(entries[0]!);

    expect(registerCalls).toBe(2);
    expect(loaded.exports.ok).toBe('a');
    expect(Object.hasOwn(globalThis, TS_HOOKS_INSTALLED)).toBe(false);
  });
});
