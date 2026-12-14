import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

interface SarifResult {
  ruleId?: string;
  level?: string;
  message?: { text?: string };
  locations?: Array<{
    physicalLocation?: {
      artifactLocation?: { uri?: string };
      region?: { startLine?: number };
    };
  }>;
}

interface SarifReport {
  runs?: Array<{ results?: SarifResult[] }>;
}

const REPO_ROOT = resolve(import.meta.dir, '..');
const WORK_DIR = join(REPO_ROOT, '.codeql-local');
const DB_DIR = join(WORK_DIR, 'db');
const SARIF_PATH = join(WORK_DIR, 'results.sarif');
const SUITE = 'codeql/javascript-queries:codeql-suites/javascript-security-extended.qls';

function readNumFlag(argv: string[], flag: string, envKey: string, fallback: number): number {
  const idx = argv.indexOf(flag);
  const raw = idx !== -1 ? argv[idx + 1] : process.env[envKey];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function hasBinary(name: string): boolean {
  const res = spawnSync('which', [name], { stdio: 'ignore' });
  return res.status === 0;
}

function runLimited(
  commandArgs: string[],
  cpuQuotaPct: number,
  useSystemd: boolean,
  useIonice: boolean
): void {
  let cmd = 'gh';
  let args = ['codeql', ...commandArgs];

  if (hasBinary('nice')) {
    args = ['-n', '10', cmd, ...args];
    cmd = 'nice';
  }
  if (useIonice) {
    args = ['-c2', '-n7', cmd, ...args];
    cmd = 'ionice';
  }
  if (useSystemd) {
    args = ['--user', '--scope', '-p', `CPUQuota=${cpuQuotaPct}%`, cmd, ...args];
    cmd = 'systemd-run';
  }

  const res = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status ?? 1}): ${cmd} ${args.join(' ')}`);
  }
}

function main(): void {
  if (!hasBinary('gh')) {
    console.error('GitHub CLI (`gh`) is required for `pnpm security:codeql`.');
    process.exit(1);
  }
  const extCheck = spawnSync('gh', ['codeql', 'version'], { stdio: 'ignore' });
  if (extCheck.status !== 0) {
    console.error('CodeQL extension is not installed. Run: gh extension install github/gh-codeql');
    process.exit(1);
  }

  const argv = process.argv.slice(2);
  const cpuCount = Math.max(1, os.cpus().length);
  const totalRamMb = Math.floor(os.totalmem() / (1024 * 1024));

  const cpuPct = Math.min(90, Math.max(10, readNumFlag(argv, '--cpu-pct', 'NEXTRUSH_CODEQL_CPU_PCT', 50)));
  const threads = Math.max(1, Math.floor((cpuCount * cpuPct) / 100));
  const cpuQuotaPct = Math.max(100, Math.round(cpuCount * cpuPct));
  const defaultRamMb = Math.min(4096, Math.max(1024, Math.floor((totalRamMb * 40) / 100)));
  const ramMb = Math.min(totalRamMb, Math.max(1024, readNumFlag(argv, '--ram-mb', 'NEXTRUSH_CODEQL_RAM_MB', defaultRamMb)));

  const useSystemd =
    process.platform === 'linux' &&
    hasBinary('systemd-run') &&
    spawnSync('systemd-run', ['--user', '--scope', '-p', `CPUQuota=${cpuQuotaPct}%`, 'true'], { stdio: 'ignore' })
      .status === 0;
  const useIonice = process.platform === 'linux' && hasBinary('ionice');

  mkdirSync(WORK_DIR, { recursive: true });
  rmSync(DB_DIR, { recursive: true, force: true });

  console.log(
    `[codeql] hosts=${cpuCount} CPUs, cap=${cpuPct}% (${threads} threads, cgroup=${useSystemd ? `${cpuQuotaPct}%` : 'nice-only'}), ram=${ramMb}MB`
  );

  runLimited(
    [
      'database',
      'create',
      DB_DIR,
      '--overwrite',
      '--language=javascript-typescript',
      '--build-mode=none',
      '--codescanning-config=.github/codeql/codeql-config.yml',
      `--threads=${threads}`,
      `--ram=${ramMb}`,
      '--source-root=.',
    ],
    cpuQuotaPct,
    useSystemd,
    useIonice
  );

  runLimited(
    [
      'database',
      'analyze',
      DB_DIR,
      SUITE,
      '--download',
      '--format=sarif-latest',
      `--output=${SARIF_PATH}`,
      `--threads=${threads}`,
      `--ram=${ramMb}`,
    ],
    cpuQuotaPct,
    useSystemd,
    useIonice
  );

  const report = JSON.parse(readFileSync(SARIF_PATH, 'utf8')) as SarifReport;
  const results = (report.runs ?? []).flatMap((run) => run.results ?? []);

  if (results.length === 0) {
    console.log(`[codeql] PASS: 0 alerts across ${SUITE}`);
    return;
  }

  console.error(`[codeql] FOUND ${results.length} alert(s):`);
  for (const r of results) {
    const loc = r.locations?.[0]?.physicalLocation;
    const uri = loc?.artifactLocation?.uri ?? '<unknown>';
    const line = loc?.region?.startLine ?? 0;
    console.error(`- [${r.level ?? 'warning'}] ${r.ruleId ?? 'unknown'} @ ${uri}:${line} — ${r.message?.text ?? ''}`);
  }
  process.exit(1);
}

main();
