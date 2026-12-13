/// <reference types="node" />

import { spawn } from 'node:child_process';

const RELEASE_RELEVANT = /(^|\/)package\.json$|(^|\/)\.changeset\//;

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

main().catch(() => {
  process.exitCode = 1;
});
