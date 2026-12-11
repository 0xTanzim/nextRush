import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAppEntry } from '../app-entry/load-app-entry.js';

const AX_CAPTURE = Symbol.for('nextrush.ax.capture');

const SERVE_PRELUDE = `
const capture = globalThis[Symbol.for('nextrush.ax.capture')];
export async function serve(app, options) {
  if (typeof capture === 'function') return capture(app);
  throw new Error('REAL_LISTEN_REACHED on port ' + options.port);
}
`;

describe('loadAppEntry', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nextrush-entry-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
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

  it('restores a previously installed AX_CAPTURE slot after loading', async () => {
    const previous = (): unknown => undefined;
    (globalThis as Record<symbol, unknown>)[AX_CAPTURE] = previous;
    const entry = writeEntry('restore.mjs', `export const app = {};\n`);

    await loadAppEntry(entry);

    expect((globalThis as Record<symbol, unknown>)[AX_CAPTURE]).toBe(previous);
    Reflect.deleteProperty(globalThis, AX_CAPTURE);
  });

  it('removes the capture slot and rethrows when the entry fails to import', async () => {
    const entry = writeEntry('broken.mjs', `throw new Error('entry exploded');\n`);

    await expect(loadAppEntry(entry)).rejects.toThrow('entry exploded');
    expect((globalThis as Record<symbol, unknown>)[AX_CAPTURE]).toBeUndefined();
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
