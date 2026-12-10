import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAppEntry } from '../app-entry/load-app-entry.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('loadAppEntry multi-file TypeScript ESM resolution', () => {
  it('loads a .ts entry that imports sibling .ts files using .js relative specifiers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-load-ts-'));
    tempDirs.push(dir);

    writeFileSync(
      join(dir, 'helper.ts'),
      'export interface Greeting { readonly ok: boolean; readonly message: string }\n' +
        'export function makeGreeting(): Greeting { return { ok: true, message: "loaded-from-ts" }; }\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'index.ts'),
      'import { makeGreeting } from "./helper.js";\n' +
        'console.log("captured-import-noise");\n' +
        'export const result = makeGreeting();\n',
      'utf8',
    );

    const loaded = await loadAppEntry(join(dir, 'index.ts'));
    expect(loaded.exports.result).toEqual({ ok: true, message: 'loaded-from-ts' });
    expect(loaded.logs).toContain('captured-import-noise');
  });
});
