import { describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HOOK_PATH = path.resolve(import.meta.dirname, '../git-hooks/pre-commit.ts');

async function loadHook(): Promise<{
  readonly oxlintArgsForStagedFiles: (files: readonly string[]) => string[];
}> {
  return import(HOOK_PATH) as Promise<{
    readonly oxlintArgsForStagedFiles: (files: readonly string[]) => string[];
  }>;
}

function runOxlint(args: readonly string[]): { readonly exitCode: number; readonly output: string } {
  const result = Bun.spawnSync(['pnpm', 'exec', 'oxlint', ...args], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

describe('pre-commit lint of generated files that oxlint ignores', () => {
  it('lets staged website public sandbox files pass when ignore patterns drop every file', async () => {
    const { oxlintArgsForStagedFiles } = await loadHook();
    const files = ['apps/website/public/sandbox/worker.js'];
    const result = runOxlint(oxlintArgsForStagedFiles(files));
    expect(result.exitCode).toBe(0);
    expect(result.output).not.toContain('No files found to lint');
  });

  it('still fails when a staged file contains a debugger statement', async () => {
    const { oxlintArgsForStagedFiles } = await loadHook();
    const dir = mkdtempSync(path.join(tmpdir(), 'nextrush-pre-commit-lint-'));
    const file = path.join(dir, 'has-debugger.js');
    writeFileSync(file, 'debugger;\n');
    const result = runOxlint(oxlintArgsForStagedFiles([file]));
    expect(result.exitCode).not.toBe(0);
    expect(result.output.toLowerCase()).toContain('debugger');
  });
});
