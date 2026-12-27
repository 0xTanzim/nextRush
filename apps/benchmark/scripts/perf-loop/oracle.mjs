import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { REPO_ROOT, ROOT_DIR } from '../../src/core/paths.js';

export function stripAnsi(s) {
  return stripVTControlCharacters(String(s ?? ''));
}

export function parseVitestSummary(output) {
  const clean = stripAnsi(output);
  const testsLine = /Tests\s+([^\n]+)/i.exec(clean);
  if (!testsLine) return null;
  const segment = testsLine[1];
  const passed = Number(/(\d+)\s+passed/i.exec(segment)?.[1] ?? 0);
  const failed = Number(/(\d+)\s+failed/i.exec(segment)?.[1] ?? 0);
  const skipped = Number(/(\d+)\s+skipped/i.exec(segment)?.[1] ?? 0);
  return { passed, failed, skipped, executed: passed + failed };
}

export function parseDevCheckProbeCounts(output) {
  const clean = stripAnsi(output);
  const m = /PASS\s+(\d+)\s+WARN\s+(\d+)\s+KNOWN\s+(\d+)\s+FAIL\s+(\d+)/.exec(clean);
  if (!m) return null;
  return {
    pass: Number(m[1]),
    warn: Number(m[2]),
    known: Number(m[3]),
    fail: Number(m[4]),
    executed: Number(m[1]) + Number(m[4]),
  };
}

export function runOracleChecks({ pkgFilter, runtimes }) {
  const results = { passed: true, checks: [], totalExecuted: 0, totalSkipped: 0, failures: [] };

  if (pkgFilter) {
    const r = spawnSync('pnpm', ['--filter', pkgFilter, 'test'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 180_000 });
    const parsed = parseVitestSummary(r.stdout + '\n' + r.stderr);
    const ok = r.status === 0 && parsed !== null && parsed.executed > 0 && parsed.skipped === 0 && parsed.failed === 0;
    results.checks.push({ name: `vitest:${pkgFilter}`, status: r.status, parsed });
    if (parsed) {
      results.totalExecuted += parsed.executed;
      results.totalSkipped += parsed.skipped;
    }
    if (!ok) {
      results.passed = false;
      results.failures.push(`vitest:${pkgFilter} failed or skipped (exit=${r.status}, parsed=${JSON.stringify(parsed)})`);
    }
  }

  for (const rt of runtimes) {
    if (rt !== 'bun' && rt !== 'node') continue;
    const r = spawnSync('node', [join(ROOT_DIR, 'suites/dev-check/check.mjs'), 'probe', '--rt', rt], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 120_000,
    });
    const parsed = parseDevCheckProbeCounts(r.stdout + '\n' + r.stderr);
    const ok = r.status === 0 && parsed !== null && parsed.fail === 0 && parsed.executed > 0;
    results.checks.push({ name: `probe:${rt}`, status: r.status, parsed });
    if (parsed) results.totalExecuted += parsed.executed;
    if (!ok) {
      results.passed = false;
      results.failures.push(`dev-check probe --rt ${rt} failed (exit=${r.status})`);
    }
  }

  return results;
}
