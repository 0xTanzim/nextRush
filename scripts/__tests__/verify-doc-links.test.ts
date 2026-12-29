import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

const SCRIPT_PATH = path.resolve(import.meta.dirname, '../verify-doc-links.ts');

function initFixture(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'nextrush-doc-links-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(path.join(dir, '.gitignore'), '.redteam/\n');
  mkdirSync(path.join(dir, '.redteam'), { recursive: true });
  writeFileSync(path.join(dir, '.redteam/FINAL_REPORT.md'), '# local only\n');
  mkdirSync(path.join(dir, 'docs/audits'), { recursive: true });
  writeFileSync(path.join(dir, 'docs/tracked.md'), '# tracked\n');
  execFileSync('git', ['add', '.gitignore', 'docs/tracked.md'], { cwd: dir });
  return dir;
}

describe('verify-doc-links untracked/gitignored target check', () => {
  it('fails when a tracked doc links to an existing gitignored file', () => {
    const dir = initFixture();
    try {
      const docPath = path.join(dir, 'docs/audits/05-security-architecture-audit.md');
      writeFileSync(docPath, 'See [report](../../.redteam/FINAL_REPORT.md).\n');
      execFileSync('git', ['add', 'docs/audits/05-security-architecture-audit.md'], { cwd: dir });

      let stderr = '';
      let exitCode = 0;
      try {
        execFileSync('bun', [SCRIPT_PATH], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        const e = err as { status?: number; stderr?: string };
        exitCode = e.status ?? 1;
        stderr = e.stderr ?? '';
      }

      assert.equal(exitCode, 1);
      assert.match(stderr, /untracked\/gitignored/);
      assert.match(stderr, /\.redteam\/FINAL_REPORT\.md/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes when links point to tracked files or inline-quoted gitignored paths', () => {
    const dir = initFixture();
    try {
      const docPath = path.join(dir, 'docs/audits/05-security-architecture-audit.md');
      writeFileSync(
        docPath,
        'See [tracked](../tracked.md) and `.redteam/FINAL_REPORT.md`.\n',
      );
      execFileSync('git', ['add', 'docs/audits/05-security-architecture-audit.md'], { cwd: dir });

      const stdout = execFileSync('bun', [SCRIPT_PATH], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      assert.match(stdout, /Documentation link check passed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
