import { describe, expect, it } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '../..');

function createCleanCheckoutFixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'nextrush-sync-docs-clean-'));
  const trackedFiles = [
    'scripts/sync-docs.ts',
    'README.md',
    'apps/website/src/data/benchmark-data.generated.json',
    'apps/website/content/docs/getting-started/benchmarking.mdx',
  ];
  for (const rel of trackedFiles) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(join(REPO_ROOT, rel), dest);
  }
  return root;
}

describe('scripts/sync-docs.ts', () => {
  it('passes --check in a clean checkout where gitignored benchmark results are absent', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const res = spawnSync('bun', [join(cleanRoot, 'scripts/sync-docs.ts'), '--check'], {
        cwd: cleanRoot,
        encoding: 'utf8',
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('Docs sync check passed');
    } finally {
      rmSync(cleanRoot, { recursive: true, force: true });
    }
  });

  it('still fails when an explicit --bench-dir does not exist', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const res = spawnSync(
        'bun',
        [join(cleanRoot, 'scripts/sync-docs.ts'), '--check', '--bench-dir', 'apps/benchmark/results/nonexistent'],
        {
          cwd: cleanRoot,
          encoding: 'utf8',
        }
      );
      expect(res.status).not.toBe(0);
    } finally {
      rmSync(cleanRoot, { recursive: true, force: true });
    }
  });

  it('fails --check in a clean checkout when SYNC:BENCHMARK markers are missing', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      writeFileSync(join(cleanRoot, 'README.md'), '# NextRush\nNo markers here\n', 'utf8');
      const res = spawnSync('bun', [join(cleanRoot, 'scripts/sync-docs.ts'), '--check'], {
        cwd: cleanRoot,
        encoding: 'utf8',
      });
      expect(res.status).not.toBe(0);
    } finally {
      rmSync(cleanRoot, { recursive: true, force: true });
    }
  });

  it('fails --check in a clean checkout when benchmark-data.generated.json is invalid', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      writeFileSync(
        join(cleanRoot, 'apps/website/src/data/benchmark-data.generated.json'),
        '{"overallScore": []}',
        'utf8'
      );
      const res = spawnSync('bun', [join(cleanRoot, 'scripts/sync-docs.ts'), '--check'], {
        cwd: cleanRoot,
        encoding: 'utf8',
      });
      expect(res.status).not.toBe(0);
    } finally {
      rmSync(cleanRoot, { recursive: true, force: true });
    }
  });
});
