/// <reference types="node" />

import { readdir, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const LINE_THRESHOLD = 90;
const BRANCH_THRESHOLD = 85;

const KNOWN_BELOW_THRESHOLD: ReadonlySet<string> = new Set([
  '@nextrush/router',
  '@nextrush/runtime',
  '@nextrush/dev',
  '@nextrush/adapter-node',
  '@nextrush/adapter-bun',
  '@nextrush/adapter-deno',
  '@nextrush/adapter-edge',
  '@nextrush/adapter-serverless',
  '@nextrush/adapter-conformance',
  '@nextrush/websocket',
  '@nextrush/compression',
  '@nextrush/cors',
  '@nextrush/helmet',
  '@nextrush/form-data',
  '@nextrush/openapi',
  '@nextrush/rate-limit',
  '@nextrush/template',
  '@nextrush/testing',
  'nextrush',
]);

interface PackageInfo {
  readonly name: string;
  readonly dir: string;
  readonly hasTestScript: boolean;
}

interface CoverageTotals {
  readonly lines: number;
  readonly branches: number;
}

interface PackageResult {
  readonly name: string;
  readonly dir: string;
  readonly totals: CoverageTotals | null;
  readonly skipped: boolean;
  readonly excluded: boolean;
  readonly passed: boolean;
  readonly error?: string;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function discoverPackages(rootDir: string): Promise<PackageInfo[]> {
  const packagesDir = path.join(rootDir, 'packages');
  const work: string[] = [packagesDir];
  const results: PackageInfo[] = [];

  while (work.length > 0) {
    const current = work.pop();
    if (!current) break;

    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === 'dist') continue;

      const dir = path.join(current, entry.name);
      const pkgJsonPath = path.join(dir, 'package.json');

      if (await pathExists(pkgJsonPath)) {
        const pkg = JSON.parse(await readFile(pkgJsonPath, 'utf8')) as {
          name?: string;
          scripts?: Record<string, string>;
          private?: boolean;
        };
        if (pkg.name && pkg.scripts?.test && pkg.private !== true) {
          results.push({ name: pkg.name, dir, hasTestScript: true });
        }
      } else {
        work.push(dir);
      }
    }
  }

  return results;
}

async function runCoverage(pkg: PackageInfo): Promise<CoverageTotals | { error: string }> {
  try {
    await execFileAsync(
      'pnpm',
      ['exec', 'vitest', 'run', '--coverage', '--coverage.reporter=json-summary', '--reporter=dot'],
      { cwd: pkg.dir, maxBuffer: 1024 * 1024 * 32 }
    );
  } catch (err: unknown) {
    // vitest exits non-zero on a real test failure OR a coverage threshold configured
    // locally — either way, still try to read the summary that was written before failing.
    const summaryPath = path.join(pkg.dir, 'coverage', 'coverage-summary.json');
    if (!(await pathExists(summaryPath))) {
      const message = err instanceof Error ? err.message : String(err);
      return { error: `test run failed before producing coverage: ${message.slice(0, 500)}` };
    }
  }

  const summaryPath = path.join(pkg.dir, 'coverage', 'coverage-summary.json');
  if (!(await pathExists(summaryPath))) {
    return { error: 'no coverage-summary.json produced' };
  }

  const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
    total: { lines: { pct: number }; branches: { pct: number } };
  };

  return { lines: summary.total.lines.pct, branches: summary.total.branches.pct };
}

async function runTurboCoverage(rootDir: string, packages: readonly PackageInfo[]): Promise<void> {
  const turboArgs = ['exec', 'turbo', 'run', 'test:coverage', '--continue', '--output-logs=errors-only'];
  for (const pkg of packages) turboArgs.push(`--filter=${pkg.name}`);
  try {
    await execFileAsync(
      'pnpm',
      turboArgs,
      { cwd: rootDir, maxBuffer: 1024 * 1024 * 64 }
    );
  } catch {
    // Task failures and coverage-threshold exits still produce summaries;
    // per-package outcomes below decide the gate.
  }
}

async function readSummary(pkg: PackageInfo): Promise<CoverageTotals | null> {
  const summaryPath = path.join(pkg.dir, 'coverage', 'coverage-summary.json');
  try {
    const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
      total: { lines: { pct: number }; branches: { pct: number } };
    };
    return { lines: summary.total.lines.pct, branches: summary.total.branches.pct };
  } catch {
    return null;
  }
}

function meetsThreshold(totals: CoverageTotals): boolean {
  return totals.lines >= LINE_THRESHOLD && totals.branches >= BRANCH_THRESHOLD;
}

async function checkPackage(pkg: PackageInfo): Promise<PackageResult> {
  const fromTurbo = await readSummary(pkg);
  const outcome = fromTurbo ?? (await runCoverage(pkg));

  if ('error' in outcome) {
    const excluded = KNOWN_BELOW_THRESHOLD.has(pkg.name);
    return { name: pkg.name, dir: pkg.dir, totals: null, skipped: false, excluded, passed: false, error: outcome.error };
  }

  const excluded = KNOWN_BELOW_THRESHOLD.has(pkg.name);
  const passed = excluded || meetsThreshold(outcome);
  return { name: pkg.name, dir: pkg.dir, totals: outcome, skipped: false, excluded, passed };
}

function formatResult(result: PackageResult): string {
  const totalsStr = result.totals
    ? `lines ${result.totals.lines.toFixed(2)}% / branches ${result.totals.branches.toFixed(2)}%`
    : `error: ${result.error ?? 'unknown'}`;
  const tag = result.excluded ? '⚠ EXCLUDED (tracked follow-up)' : result.passed ? '✅ PASS' : '❌ FAIL';
  return `${tag} ${result.name} — ${totalsStr}`;
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const filterIdx = process.argv.indexOf('--filter');
  const filterArg = filterIdx !== -1 ? process.argv[filterIdx + 1] : undefined;
  const filterNames = filterArg
    ? new Set(filterArg.split(',').map((s) => s.trim()))
    : undefined;
  const discovered = await discoverPackages(repoRoot);
  const packages = filterNames
    ? discovered.filter((p) => filterNames.has(p.name))
    : discovered;
  const enforcedPackages = packages.filter((p) => !KNOWN_BELOW_THRESHOLD.has(p.name));
  const excludedPackages = packages.filter((p) => KNOWN_BELOW_THRESHOLD.has(p.name));

  console.log(
    `Checking coverage for ${String(enforcedPackages.length)} enforced package(s) ` +
      `(skipping ${String(excludedPackages.length)} excluded; ≥${String(LINE_THRESHOLD)}% lines / ≥${String(BRANCH_THRESHOLD)}% branches)...\n`
  );

  if (enforcedPackages.length > 0) {
    await runTurboCoverage(repoRoot, enforcedPackages);
  }

  const results: PackageResult[] = [];
  for (const pkg of enforcedPackages) {
    const result = await checkPackage(pkg);
    console.log(formatResult(result));
    results.push(result);
  }
  for (const pkg of excludedPackages) {
    console.log(`⚠ EXCLUDED (tracked follow-up) ${pkg.name} — skipped`);
  }

  const failures = results.filter((r) => !r.passed);

  console.log('');
  if (failures.length > 0) {
    console.error(`❌ Coverage gate failed for ${String(failures.length)} package(s):`);
    for (const f of failures) {
      console.error(
        `  - ${f.name}: ${f.totals ? `lines ${f.totals.lines.toFixed(2)}% / branches ${f.totals.branches.toFixed(2)}%` : (f.error ?? 'unknown')}`
      );
    }
    process.exitCode = 1;
    return;
  }

  console.log('✅ Coverage gate passed for all non-excluded packages.');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
