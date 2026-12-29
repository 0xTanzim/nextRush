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

  it('fails --check in a clean checkout when README.md benchmark block diverges from benchmark-data.generated.json', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const readmePath = join(cleanRoot, 'README.md');
      const data = JSON.parse(
        readFileSync(join(cleanRoot, 'apps/website/src/data/benchmark-data.generated.json'), 'utf8')
      ) as { overallScore: Array<{ ratio: number }> };
      const firstRatio = data.overallScore[0]!.ratio.toFixed(3);
      const staleReadme = readFileSync(readmePath, 'utf8').replaceAll(firstRatio, '9.999');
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

  it('writes v7-safe benchmarking MDX without legacy Callout tags', () => {
    const mdx = readFileSync(
      join(REPO_ROOT, 'apps/website/content/docs/getting-started/benchmarking.mdx'),
      'utf8'
    );
    const generator = readFileSync(join(REPO_ROOT, 'scripts/sync-docs.ts'), 'utf8');
    expect(generator).not.toContain('<Callout');
    expect(mdx).not.toContain('<Callout');
    expect(mdx).toContain('<CheckListCard');
    expect(mdx).not.toMatch(/[—–]/);
    expect(mdx).not.toMatch(/cells : /);
  });

  it('fails --check in a clean checkout when benchmarking.mdx diverges from benchmark-data.generated.json', () => {
    const cleanRoot = createCleanCheckoutFixture();
    try {
      const mdxPath = join(cleanRoot, 'apps/website/content/docs/getting-started/benchmarking.mdx');
      const data = JSON.parse(
        readFileSync(join(cleanRoot, 'apps/website/src/data/benchmark-data.generated.json'), 'utf8')
      ) as { runMeta: { runId: string } };
      const staleMdx = readFileSync(mdxPath, 'utf8').replaceAll(data.runMeta.runId, 'stale-run-id');
      writeFileSync(mdxPath, staleMdx, 'utf8');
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
