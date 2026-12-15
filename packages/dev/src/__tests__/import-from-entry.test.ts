import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importFromEntry } from '../app-entry/import-from-entry.js';

interface ClassModule {
  readonly getModuleMetadata: (target: object) => unknown;
}

describe('importFromEntry', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nr-import-from-entry-'));
    mkdirSync(join(dir, 'node_modules', '@nextrush'), { recursive: true });
    symlinkSync(resolve(process.cwd(), '../class'), join(dir, 'node_modules', '@nextrush', 'class'));
    symlinkSync(resolve(process.cwd(), '../core'), join(dir, 'node_modules', '@nextrush', 'core'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns the same module instance the entry itself imports, so decorator metadata is shared', async () => {
    const entry = join(dir, 'app.mjs');
    writeFileSync(
      entry,
      `import { Module, getModuleMetadata } from '@nextrush/class';
class AppModule {}
Module({ providers: [] })(AppModule);
export { AppModule, getModuleMetadata as gm };
`,
    );

    const fixture = (await import(entry)) as { AppModule: object; gm: (target: object) => unknown };
    const resolved = await importFromEntry<ClassModule>(entry, '@nextrush/class');

    expect(fixture.gm(fixture.AppModule)).toEqual({ providers: [] });
    expect(resolved.getModuleMetadata(fixture.AppModule)).toEqual({ providers: [] });
    expect(resolved.getModuleMetadata).toBe(fixture.gm);
  });

  it('resolves a package from the entry location instead of from the dev package', async () => {
    const entry = join(dir, 'app.mjs');
    writeFileSync(entry, 'export {};\n');

    const core = await importFromEntry<{ createApp: unknown }>(entry, '@nextrush/core');

    expect(typeof core.createApp).toBe('function');
  });
});
