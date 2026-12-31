import { PROFILES } from '../../catalog/profiles.js';
import { suiteNames } from '../../catalog/scenarios.js';
import { EXIT, EXIT_MEANING } from '../core/exit-codes.js';
import { driverIds } from '../drivers/index.js';
import { runtimeIds } from '../exec/runtimes.js';

const choices = (list) => () => list().join('|');

export const RUN_OPTIONS = Object.freeze([
  { name: 'profile', type: 'value', metavar: choices(() => Object.keys(PROFILES)), publishSafe: true, group: 'selection', description: 'Run profile; sets duration, connections, runs and publishability.' },
  { name: 'suite', type: 'value', metavar: choices(() => [...suiteNames().slice(1), 'all']), publishSafe: true, group: 'selection', description: 'Scenario suite to run.' },
  { name: 'scenario', type: 'value', metavar: 'id', group: 'selection', description: 'Run one scenario id (see --describe, suites.all).' },
  { name: 'rt', type: 'value', metavar: choices(runtimeIds), publishSafe: true, group: 'selection', description: 'Select every registered target for one runtime.' },
  { name: 'frameworks', type: 'value', metavar: 'id1,id2', publishSafe: true, group: 'selection', description: 'Comma-separated target ids (see --describe, targets).' },
  { name: 'framework', type: 'value', metavar: 'id', publishSafe: true, group: 'selection', description: 'Single target id; same as --frameworks with one id.' },
  { name: 'compare', type: 'boolean', publishSafe: true, group: 'selection', description: 'Use the default comparison set of targets.' },
  { name: 'tool', type: 'value', metavar: choices(driverIds), publishSafe: true, group: 'driver', description: 'Load generator. Defaults to the highest-ranked installed driver (wrk when installed).' },
  { name: 'duration', type: 'value', metavar: '5s', group: 'timing', description: 'Per-cell measurement duration; whole number with s, m or h (a bare integer means seconds).' },
  { name: 'runs', type: 'value', metavar: 'N', group: 'timing', description: 'Measured repetitions per configuration.' },
  { name: 'connections', type: 'value', metavar: '64,256', group: 'timing', description: 'Comma-separated concurrency levels.' },
  { name: 'warmup', type: 'value', metavar: '2s', group: 'timing', description: 'Per-framework warmup duration; 0 turns it off.' },
  { name: 'scenario-warmup', type: 'value', metavar: '1s', group: 'timing', description: 'Per-scenario warmup duration; 0 turns it off.' },
  { name: 'cooldown', type: 'value', metavar: 'ms', group: 'timing', description: 'Pause between frameworks, in milliseconds.' },
  { name: 'pause', type: 'value', metavar: 'ms', group: 'timing', description: 'Pause between scenarios, in milliseconds.' },
  { name: 'rate', type: 'value', metavar: 'rps', group: 'driver', description: 'Open-loop latency mode: offer this many requests per second (oha only). Not a throughput measurement; never publishable.' },
  { name: 'rate-sweep', type: 'boolean', publishSafe: true, group: 'driver', description: 'Run an isolated post-benchmark open-loop oha latency-vs-RPS sweep without affecting headline RPS.' },
  { name: 'rates', type: 'value', metavar: 'csv', publishSafe: true, group: 'driver', description: 'Comma-separated target rates (pct <=100 or RPS >100) for --rate-sweep (default 25,50,75,90).' },
  { name: 'port', type: 'value', metavar: '8080', publishSafe: true, group: 'driver', description: 'Server listen/target port (default 8080, or NR_BENCH_PORT).' },
  { name: 'rotate', type: 'boolean', publishSafe: true, group: 'fairness', description: 'Counterbalance measurement order across repeats.' },
  { name: 'shuffle', type: 'boolean', group: 'fairness', description: 'Shuffle framework order once; not counterbalanced, so not publishable as a ranking.' },
  { name: 'pin', type: 'value', metavar: 'cpus', group: 'fairness', description: 'Pin the server to these CPUs.' },
  { name: 'client-pin', type: 'value', metavar: 'cpus', group: 'fairness', description: 'Pin the load generator to these CPUs.' },
  { name: 'no-pin', type: 'boolean', group: 'fairness', description: 'Disable automatic SMT-disjoint CPU pinning.' },
  { name: 'no-validate', type: 'boolean', group: 'fairness', description: 'Skip the cross-framework parity check; the run is then not publishable.' },
  { name: 'perf', type: 'boolean', group: 'diagnostics', description: 'Attach Linux perf stat during load.' },
  { name: 'perf-events', type: 'value', metavar: 'csv', group: 'diagnostics', description: 'perf stat event list.' },
  { name: 'trace-gc', type: 'boolean', group: 'diagnostics', description: 'Record garbage-collection traces for the server.' },
  { name: 'gc-pass', type: 'boolean', publishSafe: true, group: 'diagnostics', description: 'Run an isolated post-benchmark GC/RSS saturation pass (Node --trace-gc, Bun RSS) without polluting headline RPS.' },
  { name: 'diagnostic-saturation', type: 'boolean', group: 'diagnostics', description: 'Diagnostic run at saturating load; the run is never publishable.' },
  { name: 'mode', type: 'value', metavar: 'developer|controlled', group: 'fairness', description: 'Operating mode: developer (default, diagnostic) or controlled (automatically enforced by --publish).' },
  { name: 'cgroup', type: 'value', metavar: 'auto|off', group: 'fairness', description: 'Wrap server/driver in systemd user scopes when available (default auto).' },
  { name: 'yield-timeout', type: 'value', metavar: 'dur', group: 'timing', description: 'Maximum wait duration while yielding to desktop contention (default 180s).' },
  { name: 'max-cell-retries', type: 'value', metavar: 'N', group: 'timing', description: 'Maximum retries per invalidated cell (default 0; original attempt is always retained).' },
  { name: 'recover', type: 'boolean', group: 'diagnostics', description: 'Run stale benchmark scope/lease recovery check and exit.' },
  { name: 'results-dir', type: 'value', metavar: 'path', publishSafe: true, group: 'output', description: 'Write results here instead of the package results directory.' },
  { name: 'json', type: 'boolean', publishSafe: true, group: 'output', description: 'Machine mode: stdout carries exactly one JSON document, all human output goes to stderr.' },
  { name: 'plan', type: 'boolean', publishSafe: true, group: 'output', description: 'Resolve everything a run would do, print it as JSON, start nothing, exit 0.' },
  { name: 'publish', type: 'boolean', publishSafe: true, group: 'output', description: 'Publication mode: rejects every measurement override and fails fast on a stale build or busy host. Defaults --profile to modern.' },
  { name: 'describe', type: 'boolean', publishSafe: true, group: 'output', description: 'Print the machine-readable capability schema and exit 0.' },
  { name: 'help', type: 'boolean', aliases: ['h'], publishSafe: true, group: 'output', description: 'Print this help and exit 0.' },
]);

export const RUN_FLAGS = Object.freeze({
  values: RUN_OPTIONS.filter((option) => option.type === 'value').map((option) => option.name),
  booleans: RUN_OPTIONS.filter((option) => option.type === 'boolean').flatMap((option) => [option.name, ...(option.aliases ?? [])]),
});

const metavarOf = (option) => (typeof option.metavar === 'function' ? option.metavar() : (option.metavar ?? null));

export function describeCliOptions() {
  return RUN_OPTIONS.map(({ name, type, aliases = [], group, description, publishSafe = false, ...option }) => ({
    name,
    type,
    metavar: metavarOf(option),
    aliases,
    group,
    publishSafe,
    description,
  }));
}

export function describeExitCodes() {
  return Object.fromEntries(Object.entries(EXIT_MEANING));
}

export const ERROR_SHAPE = Object.freeze(['code', 'message', 'fix', 'docs']);

function formatOptionLine(option) {
  const flag = option.type === 'value' ? `--${option.name} <${metavarOf(option)}>` : `--${option.name}`;
  return `  ${flag.padEnd(46)} ${option.description}`;
}

export function renderHelp() {
  const groups = [...new Set(RUN_OPTIONS.map((option) => option.group))];
  const sections = groups.map(
    (group) => `${group[0].toUpperCase()}${group.slice(1)}:\n${RUN_OPTIONS.filter((o) => o.group === group).map(formatOptionLine).join('\n')}`
  );
  const exits = Object.entries(EXIT)
    .map(([name, code]) => `  ${code}  ${name.toLowerCase().replace('_', '-')}`)
    .join('\n');

  return `NextRush Benchmark Runner (nextrush-benchmark)

Usage: node scripts/run.js [options]

${sections.join('\n\n')}

Exit codes:
${exits}

Examples:
  node scripts/run.js --plan --profile modern --suite core
  node scripts/run.js --publish --suite core --rotate
  node scripts/run.js --frameworks nextrush-node,hono --suite core --duration 5s --runs 1 --connections 64
  node scripts/run.js --framework nextrush-node --scenario hello-world --tool oha --duration 5s --runs 1 --connections 64 --json

Related commands (pnpm --filter nextrush-benchmark <script>):
  describe, smoke-test, bench:validate, bench:validate:bun, bench:modern, bench:modern:bun
`;
}
