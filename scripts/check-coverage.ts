/// <reference types="node" />

import { readdir, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const LINE_THRESHOLD = 90;
const BRANCH_THRESHOLD = 85;

export const KNOWN_BELOW_THRESHOLD: ReadonlySet<string> = new Set([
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

export interface PackageInfo {
  readonly name: string;
  readonly dir: string;
  readonly hasTestScript: boolean;
  readonly isPrivate?: boolean;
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

interface ExecFailureShape {
  readonly message?: string;
  readonly stdout?: string | Buffer;
  readonly stderr?: string | Buffer;
}

export function formatCoverageCommandFailure(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const execErr = err as ExecFailureShape;
    const parts: string[] = [];
    if (execErr.message) parts.push(execErr.message.trim());
    const stderr = typeof execErr.stderr === 'string' ? execErr.stderr : execErr.stderr?.toString('utf8');
    const stdout = typeof execErr.stdout === 'string' ? execErr.stdout : execErr.stdout?.toString('utf8');
    if (stderr?.trim()) parts.push(`stderr:\n${stderr.trim()}`);
    if (stdout?.trim()) parts.push(`stdout:\n${stdout.trim()}`);
    if (parts.length > 0) return parts.join('\n\n');
  }
  return err instanceof Error ? err.message : String(err);
}

export function partitionPackagesByCoverage(packages: readonly PackageInfo[]): {
  enforced: PackageInfo[];
  nonEnforced: PackageInfo[];
} {
  const enforced: PackageInfo[] = [];
  const nonEnforced: PackageInfo[] = [];
  for (const pkg of packages) {
    if (pkg.isPrivate === true || KNOWN_BELOW_THRESHOLD.has(pkg.name)) {
      nonEnforced.push(pkg);
    } else {
      enforced.push(pkg);
    }
  }
  return { enforced, nonEnforced };
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function discoverPackages(rootDir: string, includePrivate: boolean): Promise<PackageInfo[]> {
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
        const isPrivate = pkg.private === true;
        if (pkg.name && pkg.scripts?.test && (includePrivate || !isPrivate)) {
          results.push({ name: pkg.name, dir, hasTestScript: true, isPrivate });
        }
      } else {
        work.push(dir);
      }
    }
  }

  return results;
}

async function runCoverage(pkg: PackageInfo): Promise<CoverageTotals | { error: string }> {
  let commandFailure: string | undefined;
  try {
    await execFileAsync(
      'pnpm',
      ['exec', 'vitest', 'run', '--coverage', '--coverage.reporter=json-summary', '--reporter=dot'],
      { cwd: pkg.dir, maxBuffer: 1024 * 1024 * 64 }
    );
  } catch (err: unknown) {
    commandFailure = formatCoverageCommandFailure(err);
    const summaryPath = path.join(pkg.dir, 'coverage', 'coverage-summary.json');
    if (!(await pathExists(summaryPath))) {
      return { error: `test run failed before producing coverage:\n${commandFailure}` };
    }
  }

  const summaryPath = path.join(pkg.dir, 'coverage', 'coverage-summary.json');
  if (!(await pathExists(summaryPath))) {
    return {
      error: commandFailure
        ? `no coverage-summary.json produced:\n${commandFailure}`
        : 'no coverage-summary.json produced',
    };
  }

  const summary = JSON.parse(await readFile(summaryPath, 'utf8')) as {
    total: { lines: { pct: number }; branches: { pct: number } };
  };

  return { lines: summary.total.lines.pct, branches: summary.total.branches.pct };
}

async function runTurboTask(
  rootDir: string,
  task: 'test:coverage' | 'test',
  packages: readonly PackageInfo[]
): Promise<{ ok: boolean; output?: string }> {
  if (packages.length === 0) return { ok: true };
  const turboArgs = ['exec', 'turbo', 'run', task, '--continue', '--output-logs=errors-only'];
  for (const pkg of packages) turboArgs.push(`--filter=${pkg.name}`);
  try {
    await execFileAsync('pnpm', turboArgs, { cwd: rootDir, maxBuffer: 1024 * 1024 * 64 });
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, output: formatCoverageCommandFailure(err) };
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
    const excluded = pkg.isPrivate === true || KNOWN_BELOW_THRESHOLD.has(pkg.name);
    return { name: pkg.name, dir: pkg.dir, totals: null, skipped: false, excluded, passed: false, error: outcome.error };
  }

  const excluded = pkg.isPrivate === true || KNOWN_BELOW_THRESHOLD.has(pkg.name);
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
  const withNonEnforced = process.argv.includes('--with-non-enforced');
  const filterIdx = process.argv.indexOf('--filter');
  const filterArg = filterIdx !== -1 ? process.argv[filterIdx + 1] : undefined;
  const filterNames = filterArg
    ? new Set(filterArg.split(',').map((s) => s.trim()))
    : undefined;
  const discovered = await discoverPackages(repoRoot, withNonEnforced);
  const packages = filterNames
    ? discovered.filter((p) => filterNames.has(p.name))
    : discovered;
  const { enforced: enforcedPackages, nonEnforced: excludedPackages } = partitionPackagesByCoverage(packages);

  console.log(
    `Checking coverage for ${String(enforcedPackages.length)} enforced package(s) ` +
      `(${withNonEnforced ? `plus running tests for ${String(excludedPackages.length)} non-enforced package(s)` : `skipping ${String(excludedPackages.length)} excluded`}; ≥${String(LINE_THRESHOLD)}% lines / ≥${String(BRANCH_THRESHOLD)}% branches)...\n`
  );

  const turboCoverageResult = await runTurboTask(repoRoot, 'test:coverage', enforcedPackages);
  if (!turboCoverageResult.ok && turboCoverageResult.output) {
    console.error('⚠ turbo run test:coverage reported failure(s):\n' + turboCoverageResult.output + '\n');
  }

  let nonEnforcedFailed = false;
  if (withNonEnforced && excludedPackages.length > 0) {
    const turboTestResult = await runTurboTask(repoRoot, 'test', excludedPackages);
    if (!turboTestResult.ok) {
      nonEnforcedFailed = true;
      console.error('❌ Non-enforced package tests failed:\n' + (turboTestResult.output ?? 'unknown error') + '\n');
    }
  }

  const results: PackageResult[] = [];
  for (const pkg of enforcedPackages) {
    const result = await checkPackage(pkg);
    console.log(formatResult(result));
    results.push(result);
  }
  for (const pkg of excludedPackages) {
    console.log(
      withNonEnforced
        ? `ℹ TESTED (coverage excluded) ${pkg.name}`
        : `⚠ EXCLUDED (tracked follow-up) ${pkg.name} — skipped`
    );
  }

  const failures = results.filter((r) => !r.passed);

  console.log('');
  if (failures.length > 0 || nonEnforcedFailed || !turboCoverageResult.ok) {
    if (failures.length > 0) {
      console.error(`❌ Coverage gate failed for ${String(failures.length)} package(s):`);
      for (const f of failures) {
        console.error(
          `  - ${f.name}: ${f.totals ? `lines ${f.totals.lines.toFixed(2)}% / branches ${f.totals.branches.toFixed(2)}%` : (f.error ?? 'unknown')}`
        );
      }
    }
    if (nonEnforcedFailed) {
      console.error('❌ One or more non-enforced package test suites failed (see output above).');
    }
    if (!turboCoverageResult.ok && failures.length === 0) {
      console.error('❌ turbo run test:coverage exited non-zero (see output above).');
    }
    process.exitCode = 1;
    return;
  }

  console.log('✅ Coverage gate passed for all non-excluded packages.');
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
