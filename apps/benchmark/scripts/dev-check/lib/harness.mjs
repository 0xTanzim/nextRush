import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appliesTo } from './budget-rules.mjs';
import { coversRuntime } from './known-failures.mjs';
import { hasBinary } from '../../lib/binary.js';
import { wrapWithTaskset } from '../../lib/pinning.js';
import { allocateDisjointPins } from '../../lib/system.js';
import { appendTail, isPortListening, killProcessGroup, raceReady, spawnDetached } from '../../lib/process-supervisor.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
export const has = hasBinary;

export function runtimeArgs(rt, file) {
  if (rt === 'bun' || rt === 'node') return [file];
  if (rt === 'deno') return ['run', '--allow-all', '--quiet', file];
  throw new Error(`unknown runtime: ${rt}`);
}

export function createHarness({ here, repoRoot, rt, budgets, prev, argv, selectedStages = [], built = false }) {
  const stateDir = join(here, '.out');
  mkdirSync(stateDir, { recursive: true });
  const out = mkdtempSync(join(tmpdir(), 'nextrush-devcheck-'));
  process.on('exit', () => {
    try {
      rmSync(out, { recursive: true, force: true });
    } catch {
    }
  });

  const rows = [];
  const metrics = {};
  const failures = [];
  const evaluated = new Set();
  const finalizers = [];

  const flag = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);

  function row(status, name, value, note = '') {
    rows.push({ status, name, value, note });
    if (status === 'FAIL') failures.push(name);
  }

  function record(name, value, unit = '') {
    metrics[name] = value;
    const p = prev[name];
    const delta = p ? ` (${((value - p) / p) * 100 >= 0 ? '+' : ''}${(((value - p) / p) * 100).toFixed(1)}% vs last run)` : '';
    return `${value}${unit}${delta}`;
  }

  function gate(name, value, rule, unit = '') {
    const shown = record(name, value, unit);
    if (!rule) return row('INFO', name, shown);
    if (!appliesTo(rule, rt)) {
      const scope = Array.isArray(rule.runtimes) ? rule.runtimes.join(', ') : 'no runtime';
      return row('FAIL', name, shown, `rule is scoped to ${scope}, not ${rt}`);
    }
    evaluated.add(name);
    if (rule.max !== undefined && value > rule.max) return row('FAIL', name, shown, `max ${rule.max}`);
    if (rule.min !== undefined && value < rule.min) return row('FAIL', name, shown, `min ${rule.min}`);
    const t = rule.target;
    const missed = t !== undefined && (rule.max !== undefined ? value > t : value < t);
    row(missed ? 'WARN' : 'PASS', name, shown, t !== undefined ? `target ${t}` : '');
  }

  function onFinalize(fn) {
    finalizers.push(fn);
  }

  function finalize() {
    for (const fn of finalizers) fn();
  }

  function build(entry, target, options = {}) {
    const useBuilt = options.built ?? false;
    const file = join(out, `${entry}.${target}${useBuilt ? '.built' : ''}.js`);
    const args = [join(here, 'lib/build.ts'), join(here, 'entries', `${entry}.ts`), file, target];
    if (useBuilt) args.push('--built');
    const r = spawnSync('bun', args, { encoding: 'utf8', timeout: 30_000 });
    if (r.status !== 0) throw new Error(`build ${entry} failed:\n${r.stderr || r.stdout}`);
    return { out: file, kb: JSON.parse(r.stdout.trim().split('\n').pop()).kb };
  }

  async function withServer(file, port, env, fn) {
    if (await isPortListening(port, '127.0.0.1')) {
      throw new Error(`Port 127.0.0.1:${port} is already in use before dev-check server start`);
    }
    const { serverPin } = allocateDisjointPins();
    const { command: cmd, args } = wrapWithTaskset(rt, runtimeArgs(rt, file), serverPin, { label: 'Server' });
    let stderr = '';
    const child = spawnDetached(cmd, args, {
      env: { ...process.env, PORT: String(port), ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr?.on('data', (chunk) => {
      stderr = appendTail(stderr, chunk.toString());
    });
    try {
      await raceReady({
        child,
        url: `http://127.0.0.1:${port}/`,
        timeoutMs: 8000,
        pollIntervalMs: 80,
        getStderr: () => stderr,
      });
      return await fn();
    } finally {
      await killProcessGroup(child, 500);
    }
  }

  const isKnown = (bug) => Boolean(bug) && coversRuntime(budgets.knownFailures?.[bug], rt);

  function save() {
    writeFileSync(join(stateDir, `last-run.${rt}.json`), JSON.stringify({ ...prev, ...metrics }, null, 2));
  }

  return {
    rt,
    target: rt === 'node' ? 'node' : 'bun',
    here,
    repoRoot,
    out,
    budgets,
    argv,
    selectedStages,
    evaluated,
    built,
    flag,
    row,
    record,
    gate,
    onFinalize,
    finalize,
    build,
    withServer,
    isKnown,
    save,
    rows,
    metrics,
    failures,
  };
}

export function builtContext(ctx) {
  const prefix = (name) => `built.${name}`;
  return {
    ...ctx,
    built: true,
    row: (_status, name, value, note = '') => ctx.row('INFO', prefix(name), value, note),
    record: (name, value, unit = '') => ctx.record(prefix(name), value, unit),
    gate: (name, value, _rule, unit = '') => {
      const shown = ctx.record(prefix(name), value, unit);
      ctx.row('INFO', prefix(name), shown);
    },
    build: (entry, target) => ctx.build(entry, target, { built: true }),
  };
}

export function printSummary(harness, startedAt) {
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\nNextRush dev-check  runtime=${harness.rt}  (${((Date.now() - startedAt) / 1000).toFixed(0)} s)\n`);
  for (const r of harness.rows) console.log(`${pad(r.status, 6)} ${pad(r.name, 38)} ${pad(r.value, 52)} ${r.note}`);
  const count = (s) => harness.rows.filter((r) => r.status === s).length;
  console.log(`\nPASS ${count('PASS')}  WARN ${count('WARN')}  KNOWN ${count('KNOWN')}  FAIL ${count('FAIL')}  INFO ${count('INFO')}`);
}

export const readJsonIfPresent = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
