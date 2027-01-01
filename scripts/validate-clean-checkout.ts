/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function verifyCleanCheckoutDocsSync(repoRoot = REPO_ROOT): { ok: boolean; output: string } {
  const cleanRoot = mkdtempSync(join(tmpdir(), 'nextrush-clean-checkout-guard-'));
  try {
    const trackedTargets = [
      'scripts/sync-docs.ts',
      'README.md',
      'apps/website/src/data/benchmark-v5.generated.json',
      'apps/website/content/docs/benchmarks/index.mdx',
    ];
    for (const rel of trackedTargets) {
      const dest = join(cleanRoot, rel);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(repoRoot, rel), dest);
    }

    const res = spawnSync('bun', [join(cleanRoot, 'scripts/sync-docs.ts'), '--check'], {
      cwd: cleanRoot,
      encoding: 'utf8',
    });
    const output = `${res.stdout}${res.stderr}`.trim();
    return { ok: res.status === 0, output };
  } finally {
    rmSync(cleanRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const result = verifyCleanCheckoutDocsSync();
  if (!result.ok) {
    console.error('❌ Clean-checkout CI parity guard failed (docs:sync:check failed without gitignored files):');
    console.error(result.output);
    process.exit(1);
  }
  console.log('✅ Clean-checkout CI parity guard passed (docs:sync:check succeeds without gitignored files).');
}
