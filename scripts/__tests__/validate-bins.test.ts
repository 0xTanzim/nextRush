import { describe, expect, it } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SCRIPT_PATH = path.resolve(import.meta.dirname, '../validate-bins.ts');

function writeFixture(options: {
  readonly binSource: string;
  readonly distSource: string;
}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nextrush-validate-bins-'));
  const pkgDir = path.join(dir, 'packages', 'cli');
  mkdirSync(path.join(pkgDir, 'bin'), { recursive: true });
  mkdirSync(path.join(pkgDir, 'dist'), { recursive: true });
  writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name: '@nextrush/cli-fixture',
        type: 'module',
        bin: { fixture: './bin/fixture.js' },
        files: ['bin', 'dist'],
      },
      null,
      2,
    ),
  );
  const binPath = path.join(pkgDir, 'bin', 'fixture.js');
  writeFileSync(binPath, options.binSource);
  chmodSync(binPath, 0o755);
  writeFileSync(path.join(pkgDir, 'dist', 'cli.js'), options.distSource);
  return dir;
}

function runValidator(cwd: string): { readonly exitCode: number; readonly output: string } {
  const result = Bun.spawnSync(['bun', SCRIPT_PATH], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

describe('validate-bins published dist export check', () => {
  it('fails when a published bin imports a missing dist export', () => {
    const dir = writeFixture({
      binSource: "#!/usr/bin/env node\nimport { missingCli } from '../dist/cli.js';\nmissingCli();\n",
      distSource: 'export function cli() {}\n',
    });
    try {
      const result = runValidator(dir);
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain('missingCli');
      expect(result.output).toContain('@nextrush/cli-fixture');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a published bin --help writes files into the working directory', () => {
    const dir = writeFixture({
      binSource:
        "#!/usr/bin/env node\nimport { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('--help', { recursive: true });\nwriteFileSync('--help/package.json', '{}');\nconsole.log('help-side-effect');\n",
      distSource: 'export function cli() {}\n',
    });
    try {
      const result = runValidator(dir);
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain('--help');
      expect(result.output).toContain('@nextrush/cli-fixture');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes when a published bin imports an existing dist export', () => {
    const dir = writeFixture({
      binSource:
        "#!/usr/bin/env node\nimport { cli } from '../dist/cli.js';\nif (process.argv.includes('--help')) {\n  console.log('fixture-help');\n  process.exit(0);\n}\ncli();\n",
      distSource: 'export function cli() {}\n',
    });
    try {
      const result = runValidator(dir);
      expect(result.exitCode).toBe(0);
      expect(result.output).toContain('Bin validation passed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
