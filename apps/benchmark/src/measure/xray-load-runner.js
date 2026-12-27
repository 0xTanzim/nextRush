import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseDuration } from '../core/time.js';
import { buildOhaArgs, parseOhaJson } from '../drivers/oha.js';
import { buildWrkScript, parseWrkOutput } from '../drivers/wrk.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { execDetached } from '../exec/process-supervisor.js';

export function buildWrkCliArgs({ url, scenario, connections, threads, duration, workDir, name = 'load' }) {
  const args = ['-t', String(Math.min(threads, connections)), '-c', String(connections), '-d', duration, '--latency'];
  if (scenario.method === 'POST' || scenario.body !== undefined || Object.keys(scenario.headers ?? {}).length > 0) {
    const scriptPath = join(workDir, `wrk-${name}.lua`);
    writeFileSync(scriptPath, buildWrkScript(scenario));
    args.push('-s', scriptPath);
  }
  args.push(url);
  return args;
}

export async function runWrkLoad({
  url,
  scenario,
  connections,
  threads,
  duration,
  clientPin,
  workDir,
  name = 'load',
  exec = execDetached,
}) {
  const args = buildWrkCliArgs({ url, scenario, connections, threads, duration, workDir, name });
  const { command, args: cmdArgs } = wrapWithTaskset('wrk', args, clientPin, { label: 'Client' });
  const durSec = parseDuration(duration);
  const startedAt = Date.now();
  const { stdout } = await exec(command, cmdArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const wallDurationSec = Math.round(((Date.now() - startedAt) / 1000) * 100) / 100;
  if (!String(stdout ?? '').trim()) {
    throw new Error('wrk exited 0 with empty stdout');
  }
  const parsed = parseWrkOutput(stdout);
  if (!Number.isFinite(parsed.rps) || parsed.requests <= 0) {
    throw new Error(`wrk returned invalid throughput output (requests=${parsed.requests}, rps=${parsed.rps})`);
  }
  return { ...parsed, wallDurationSec };
}

export async function runOhaLoad({
  url,
  scenario,
  connections,
  threads,
  duration,
  rate = null,
  sloMs = 5,
  clientPin,
  exec = execDetached,
}) {
  const args = buildOhaArgs({
    url,
    method: scenario.method,
    headers: scenario.headers ?? {},
    body: scenario.body,
    connections,
    threads,
    duration,
    rate,
  });
  if (!args.includes('--stats-success-breakdown')) {
    const outIdx = args.indexOf('--output-format');
    if (outIdx >= 0) args.splice(outIdx, 0, '--stats-success-breakdown');
    else args.push('--stats-success-breakdown');
  }
  const { command, args: cmdArgs } = wrapWithTaskset('oha', args, clientPin, { label: 'Client' });
  const durSec = parseDuration(duration);
  const startedAt = Date.now();
  const { stdout } = await exec(command, cmdArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const wallDurationSec = Math.round(((Date.now() - startedAt) / 1000) * 100) / 100;
  if (!String(stdout ?? '').trim()) {
    throw new Error('oha exited 0 with empty stdout');
  }
  const successStatuses = Number.isInteger(scenario?.expectStatus) ? [scenario.expectStatus] : null;
  const parsed = parseOhaJson(stdout, { offeredRps: rate, sloMs, successStatuses });
  const pct = parsed.raw?.latencyPercentiles ?? {};
  const p95Ms = typeof pct.p95 === 'number' && Number.isFinite(pct.p95) ? Math.round(pct.p95 * 100000) / 100 : null;
  const driverDurationSec =
    typeof parsed.raw?.summary?.total === 'number' && Number.isFinite(parsed.raw.summary.total)
      ? Math.round(parsed.raw.summary.total * 100) / 100
      : null;
  return {
    ...parsed,
    p95Ms,
    wallDurationSec,
    driverDurationSec,
    loadModel: typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? 'open-loop' : 'closed-loop',
  };
}
