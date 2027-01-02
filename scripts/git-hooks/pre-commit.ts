/// <reference types="node" />

import { spawn } from 'node:child_process';

const RELEASE_RELEVANT = /(^|\/)package\.json$|(^|\/)\.changeset\//;
const LOCKFILE_RELEVANT = /(^|\/)package\.json$|(^|\/)pnpm-workspace\.yaml$|(^|\/)pnpm-lock\.yaml$/;
const LINTABLE_FILE = /\.(?:[cm]?[jt]sx?)$/;

export function oxlintArgsForStagedFiles(files: readonly string[]): string[] {
  return ['--no-error-on-unmatched-pattern', ...files];
}

function runStreaming(command: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} exited with code ${String(code)}`));
    });
  });
}

async function getStagedFiles(): Promise<string[]> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { stdout } = await promisify(execFile)('git', [
    'diff',
    '--cached',
    '--name-only',
    '--diff-filter=ACM',
  ]);
  return stdout.split('\n').filter(Boolean);
}

async function main(): Promise<void> {
  const staged = await getStagedFiles();
  const touchesReleaseState = staged.some((file) => RELEASE_RELEVANT.test(file));
  const touchesLockfileState = staged.some((file) => LOCKFILE_RELEVANT.test(file));
  const lintFiles = staged.filter((file) => LINTABLE_FILE.test(file));

  if (lintFiles.length > 0) {
    console.log(`ℹ pre-commit: linting ${String(lintFiles.length)} staged file(s) with oxlint...`);
    try {
      await runStreaming('pnpm', ['exec', 'oxlint', ...oxlintArgsForStagedFiles(lintFiles)]);
    } catch {
      console.error('❌ pre-commit blocked: oxlint failed on staged files (see output above).');
      throw new Error('oxlint failed');
    }
  }

  if (touchesLockfileState) {
    console.log('ℹ pre-commit: checking frozen lockfile parity with pnpm-workspace.yaml...');
    try {
      await runStreaming('pnpm', ['install', '--frozen-lockfile', '--lockfile-only', '--ignore-scripts']);
    } catch {
      console.error('❌ pre-commit blocked: lockfile/catalog mismatch. Run `pnpm install --no-frozen-lockfile` and stage pnpm-lock.yaml.');
      throw new Error('frozen lockfile check failed');
    }
  }

  if (!touchesReleaseState) {
    console.log(
      'ℹ pre-commit: no package.json / .changeset/ changes staged — skipping release-state guard.'
    );
    return;
  }

  console.log(
    'ℹ pre-commit: package.json or .changeset/ changes detected — running release-state guard...'
  );
  try {
    await runStreaming('pnpm', ['verify:release-state']);
  } catch {
    console.error('❌ pre-commit blocked: release-state guard failed (see output above).');
    throw new Error('release-state guard failed');
  }
}

if (import.meta.main) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
