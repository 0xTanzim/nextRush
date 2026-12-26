import { execSync } from 'node:child_process';

import { hasBinary } from '../core/binary.js';
import { parseDuration } from '../core/time.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { execDetached } from '../exec/process-supervisor.js';
import { parseWrkOutput, writeGeneratedScript, needsGeneratedScript } from './wrk.js';

export function hasWrk2() {
  return hasBinary('wrk2');
}

export function readWrk2Version() {
  try {
    const out = execSync('wrk2 --version 2>&1; exit 0', { encoding: 'utf8', timeout: 3000 });
    const match = /wrk\s+([\d.]+[\w.-]*)/.exec(out);
    return match ? `wrk2 (${match[1]})` : 'wrk2 (version unknown)';
  } catch {
    return 'wrk2 (not installed)';
  }
}

export function buildWrk2Args({
  url,
  connections = 64,
  threads = 2,
  duration = '30s',
  rate,
  latency = true,
  scriptPath,
  headers = {},
}) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('wrk2 requires a positive finite --rate (requests/sec)');
  }
  const args = [
    '-c',
    String(connections),
    '-t',
    String(Math.max(1, Math.min(threads, connections))),
    '-d',
    duration,
    '-R',
    String(Math.round(rate)),
  ];
  if (latency) args.push('--latency');
  if (scriptPath) args.push('-s', scriptPath);
  for (const [name, value] of Object.entries(headers || {})) {
    args.push('-H', `${name}: ${value}`);
  }
  args.push(url);
  return args;
}

export function parseWrk2Output(output) {
  const base = parseWrkOutput(output);
  const pct = (re) => re.exec(output)?.[1] ?? null;
  return {
    ...base,
    driver: 'wrk2',
    latency: {
      ...base.latency,
      p50: pct(/50\.000%\s+([\d.]+\w+)/) ?? base.latency.p50 ?? null,
      p75: pct(/75\.000%\s+([\d.]+\w+)/) ?? base.latency.p75 ?? null,
      p90: pct(/90\.000%\s+([\d.]+\w+)/) ?? base.latency.p90 ?? null,
      p99: pct(/99\.000%\s+([\d.]+\w+)/) ?? base.latency.p99 ?? null,
      p999: pct(/99\.900%\s+([\d.]+\w+)/),
      p9999: pct(/99\.990%\s+([\d.]+\w+)/),
      max: pct(/100\.000%\s+([\d.]+\w+)/) ?? base.latency.max ?? null,
    },
  };
}

export async function runWrk2({ pinCores = null, onSpawn = null, abortSignal = null, ...options }) {
  const args = buildWrk2Args(options);
  const { command, args: commandArgs } = wrapWithTaskset('wrk2', args, pinCores, { label: 'Client' });
  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: parseDuration(options.duration) * 1000 + 30000,
    maxBuffer: 8 * 1024 * 1024,
    onSpawn,
    abortSignal,
  });
  return parseWrk2Output(stdout);
}

export const wrk2Driver = Object.freeze({
  id: 'wrk2',
  loadModel: 'open-loop',
  binary: 'wrk2',
  capabilities: Object.freeze({ publishable: false, openLoop: true, defaultRank: null }),
  doctor: Object.freeze({ role: 'optional', purpose: 'open-loop C/HdrHistogram tail-latency cross-check against oha' }),
  isAvailable: hasWrk2,
  getVersion: readWrk2Version,
  async run(opts) {
    const wrk2Opts = {
      url: opts.url,
      connections: opts.connections,
      threads: opts.threads,
      duration: opts.duration,
      rate: opts.rate,
      latency: true,
      pinCores: opts.pinCores ?? null,
      headers: opts.scenario?.headers ?? {},
      onSpawn: opts.onSpawn ?? null,
      abortSignal: opts.abortSignal ?? null,
    };
    if (opts.runId && needsGeneratedScript(opts.scenario)) {
      wrk2Opts.scriptPath = writeGeneratedScript(opts.scenario, opts.runId);
    }
    return runWrk2(wrk2Opts);
  },
});
