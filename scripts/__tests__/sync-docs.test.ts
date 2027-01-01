import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '../..');

function createCleanCheckoutFixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'nextrush-sync-docs-clean-'));
  const trackedFiles = [
    'scripts/sync-docs.ts',
    'README.md',
    'apps/website/src/data/benchmark-v5.generated.json',
    'apps/website/content/docs/benchmarks/index.mdx',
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

  it('fails --check in a clean checkout when benchmark-v5.generated.json is invalid', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      writeFileSync(
        join(cleanRoot, 'apps/website/src/data/benchmark-v5.generated.json'),
        '{"nextrushSuites": {}}',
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

  it('fails --check in a clean checkout when README.md benchmark block diverges from benchmark-v5.generated.json', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const readmePath = join(cleanRoot, 'README.md');
      const staleReadme = readFileSync(readmePath, 'utf8').replace('0.994', '9.999');
      writeFileSync(readmePath, staleReadme, 'utf8');
      const res = spawnSync('bun', [join(cleanRoot, 'scripts/sync-docs.ts'), '--check'], {
        cwd: cleanRoot,
        encoding: 'utf8',
      });
      expect(res.status).not.toBe(0);
    } finally {
      rmSync(cleanRoot, { recursive: true, force: true });
    }
  });

  it('keeps v5 benchmarks MDX compliant with Design System v7.0 without legacy Callout tags or prose dashes', () => {
    const mdx = readFileSync(
      join(REPO_ROOT, 'apps/website/content/docs/benchmarks/index.mdx'),
      'utf8'
    );
    expect(mdx).not.toContain('<Callout');
    expect(mdx).toContain('<DocHero');
    expect(mdx).toContain('<BenchmarkSuiteNav');
    expect(mdx).toContain('<NextRushSuiteExplorer');
    expect(mdx).not.toMatch(/[—–]/);
  });

  it('fails --check in a clean checkout when benchmarks/index.mdx drops the interactive explorer', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const mdxPath = join(cleanRoot, 'apps/website/content/docs/benchmarks/index.mdx');
      const brokenMdx = readFileSync(mdxPath, 'utf8').replace('<NextRushSuiteExplorer />', 'stale');
      writeFileSync(mdxPath, brokenMdx, 'utf8');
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
