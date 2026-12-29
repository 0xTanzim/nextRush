import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseArgs } from '../cli.js';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readPackageDoc(name: 'README.md' | 'ARCHITECTURE.md'): string {
  return readFileSync(join(packageRoot, name), 'utf8');
}

describe('package docs match the CLI parser and generated functional tree', () => {
  it('rejects an invalid --style instead of silently ignoring it', () => {
    expect(() => parseArgs(['node', 'create-nextrush', '--style', 'invalid'])).toThrow(
      expect.objectContaining({ code: 'INVALID_STYLE' }),
    );
  });

  it('lists src/app.ts in the functional scaffold description', () => {
    const readme = readPackageDoc('README.md');
    const functionalSection = readme.split('### Scaffold a functional-style API')[1]?.split('### ')[0] ?? '';
    expect(functionalSection).toContain('src/app.ts');
  });

  it('documents --example on the stable CLI flag surface', () => {
    const architecture = readPackageDoc('ARCHITECTURE.md');
    const flagSurface = architecture.split('**Stable (semver-guarded):**')[1]?.split('\n')[0] ?? '';
    expect(flagSurface).toContain('--example');
  });

  it('does not claim invalid style or runtime flags are silently ignored', () => {
    const architecture = readPackageDoc('ARCHITECTURE.md');
    expect(architecture).not.toMatch(/silently ignored/);
    expect(architecture).toMatch(/INVALID_STYLE|invalid style/i);
  });
});
