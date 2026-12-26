import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getActiveAxCapture, loadAppEntry } from '../app-entry/load-app-entry.js';

const AX_CAPTURE = Symbol.for('nextrush.ax.capture');
const TEST_SERVE = Symbol.for('nextrush.test.serve');

const SERVE_PRELUDE = `
const serve = globalThis[Symbol.for('nextrush.test.serve')];
`;

describe('loadAppEntry', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nextrush-entry-'));
    (globalThis as Record<symbol, unknown>)[TEST_SERVE] = async (
      app: unknown,
      options: { port: number },
    ) => {
      const capture = getActiveAxCapture();
      if (typeof capture === 'function') return capture(app);
      throw new Error(`REAL_LISTEN_REACHED on port ${String(options.port)}`);
    };
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    Reflect.deleteProperty(globalThis, TEST_SERVE);
    Reflect.deleteProperty(globalThis, AX_CAPTURE);
  });

  function writeEntry(name: string, source: string): string {
    const file = join(dir, name);
    writeFileSync(file, source);
    return file;
  }

  it('captures the app passed to a top-level serve() without reaching a real listen', async () => {
    const entry = writeEntry(
      'index.mjs',
      `${SERVE_PRELUDE}
const app = { inspect() { return { routes: [] }; } };
globalThis.__fixtureApp = app;
await serve(app, { port: 8080 });
`,
    );

    const loaded = await loadAppEntry(entry);

    expect(loaded.captured).toBe((globalThis as Record<string, unknown>).__fixtureApp);
    expect(loaded.exports).not.toHaveProperty('app');
  });

  it('isolates console.log output from import and returns it as captured logs', async () => {
    const entry = writeEntry(
      'logs.mjs',
      `console.log('import-time debug');
export const app = { inspect() { return { routes: [] }; } };
`,
    );

    const loaded = await loadAppEntry(entry);

    expect(loaded.logs).toEqual(['import-time debug']);
    expect(typeof loaded.exports.app).toBe('object');
  });

  it('never reads or overwrites globalThis[AX_CAPTURE] during loading', async () => {
    let calls = 0;
    const unrelated = (): unknown => {
      calls += 1;
      return undefined;
    };
    (globalThis as Record<symbol, unknown>)[AX_CAPTURE] = unrelated;
    const entry = writeEntry(
      'isolated-global.mjs',
      `const slot = globalThis[Symbol.for('nextrush.ax.capture')];
if (typeof slot === 'function') globalThis.__sawGlobalSlot = true;
export const app = {};
`,
    );

    const loaded = await loadAppEntry(entry);

    expect((globalThis as Record<symbol, unknown>)[AX_CAPTURE]).toBe(unrelated);
    expect(calls).toBe(0);
    expect(loaded.captured).toBeUndefined();
    Reflect.deleteProperty(globalThis, '__sawGlobalSlot');
  });

  it('clears the active capture scope and rethrows when the entry fails to import', async () => {
    const entry = writeEntry('broken.mjs', `throw new Error('entry exploded');\n`);

    await expect(loadAppEntry(entry)).rejects.toThrow('entry exploded');
    expect(getActiveAxCapture()).toBeUndefined();
    expect(Object.hasOwn(globalThis, AX_CAPTURE)).toBe(false);
  });

  it('reports a captured app even when the entry also exports a different value', async () => {
    const entry = writeEntry(
      'both.mjs',
      `${SERVE_PRELUDE}
export const app = { name: 'exported' };
await serve({ name: 'served' }, { port: 9000 });
`,
    );

    const loaded = await loadAppEntry(entry);

    expect(loaded.captured).toEqual({ name: 'served' });
    expect(loaded.exports.app).toEqual({ name: 'exported' });
  });
});
