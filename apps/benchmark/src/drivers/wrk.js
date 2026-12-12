import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { WRK_GENERATED_DIR } from '../core/paths.js';
import { parseDuration } from '../core/time.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { execDetached } from '../exec/process-supervisor.js';
import { hasBinary } from '../core/binary.js';

function escapeLuaString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export function buildWrkScript({ method = 'GET', body, headers = {} }) {
  const lines = [`wrk.method = "${method}"`];
  if (body !== undefined) lines.push(`wrk.body   = "${escapeLuaString(body)}"`);
  for (const [name, value] of Object.entries(headers)) {
    lines.push(`wrk.headers["${escapeLuaString(name)}"] = "${escapeLuaString(value)}"`);
  }
  return lines.join('\n') + '\n';
}

export function buildWrkPostScript(scenario) {
  return buildWrkScript({ ...scenario, method: 'POST' });
}

export function needsGeneratedScript(scenario) {
  if (!scenario) return false;
  if (scenario.method === 'POST' || scenario.body !== undefined) return true;
  return Object.keys(scenario.headers ?? {}).length > 0;
}

export function generatedScriptPath(scenarioId, runId) {
  return join(WRK_GENERATED_DIR, runId, `${scenarioId}.lua`);
}

export function writeGeneratedScript(scenario, runId) {
  const path = generatedScriptPath(scenario.id, runId);
  mkdirSync(join(WRK_GENERATED_DIR, runId), { recursive: true });
  writeFileSync(path, buildWrkScript(scenario));
  return path;
}

export function cleanupGeneratedScripts(runId) {
  rmSync(join(WRK_GENERATED_DIR, runId), { recursive: true, force: true });
}

export async function runWrk({
  url,
  connections,
  threads,
  duration,
  scriptPath,
  latency = true,
  pinCores = null,
  requestTimeout = '10s',
}) {
  const args = ['-c', String(connections), '-t', String(Math.min(threads, connections)), '-d', duration];
  if (latency) args.push('--latency');
  args.push('--timeout', String(requestTimeout));
  if (scriptPath) args.push('-s', scriptPath);
  args.push(url);

  const { command, args: commandArgs } = wrapWithTaskset('wrk', args, pinCores, { label: 'Client' });

  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: parseDuration(duration) * 1000 + 30000,
    maxBuffer: 8 * 1024 * 1024,
  });

  return parseWrkOutput(stdout);
}

export function parseWrkOutput(output) {
  const result = { raw: output, requests: 0, rps: 0, transferPerSec: '', latency: {}, errors: {} };

  const rpsMatch = output.match(/Requests\/sec:\s+([\d.]+)/);
  if (rpsMatch) result.rps = parseFloat(rpsMatch[1]);

  const reqMatch = output.match(/(\d+)\s+requests\s+in/);
  if (reqMatch) result.requests = parseInt(reqMatch[1], 10);

  const transferMatch = output.match(/Transfer\/sec:\s+([\d.]+\w+)/);
  if (transferMatch) result.transferPerSec = transferMatch[1];

  const latencyLine = output.match(/Latency\s+([\d.]+\w+)\s+([\d.]+\w+)\s+([\d.]+\w+)/);
  if (latencyLine) {
    result.latency.avg = latencyLine[1];
    result.latency.stdev = latencyLine[2];
    result.latency.max = latencyLine[3];
  }

  const p50 = output.match(/^\s*50%\s+([\d.]+\w+)/m);
  const p75 = output.match(/^\s*75%\s+([\d.]+\w+)/m);
  const p90 = output.match(/^\s*90%\s+([\d.]+\w+)/m);
  const p99 = output.match(/^\s*99%\s+([\d.]+\w+)/m);
  if (p50) result.latency.p50 = p50[1];
  if (p75) result.latency.p75 = p75[1];
  if (p90) result.latency.p90 = p90[1];
  if (p99) result.latency.p99 = p99[1];

  const socketErrors = output.match(
    /Socket errors:\s+connect\s+(\d+),\s+read\s+(\d+),\s+write\s+(\d+),\s+timeout\s+(\d+)/
  );
  if (socketErrors) {
    result.errors = {
      connect: parseInt(socketErrors[1], 10),
      read: parseInt(socketErrors[2], 10),
      write: parseInt(socketErrors[3], 10),
      timeout: parseInt(socketErrors[4], 10),
    };
  }

  const nonOk = output.match(/Non-2xx or 3xx responses:\s+(\d+)/);
  if (nonOk) result.errors.nonOk = parseInt(nonOk[1], 10);

  return result;
}

export function readWrkVersion() {
  try {
    const output = execSync('wrk --version 2>&1; exit 0', { encoding: 'utf-8', timeout: 3000 });
    const match = output.match(/wrk\s+([\d.]+[\w.-]*)/);
    return match ? `wrk ${match[1]}` : 'wrk (version unknown)';
  } catch {
    return 'wrk (version unknown)';
  }
}

export const wrkDriver = Object.freeze({
  id: 'wrk',
  loadModel: 'closed-loop',
  binary: 'wrk',
  capabilities: Object.freeze({ publishable: true, openLoop: false, defaultRank: 10 }),
  doctor: Object.freeze({ role: 'required', install: 'Install wrk (apt/dnf/brew install wrk).' }),
  isAvailable: () => hasBinary('wrk'),
  getVersion: readWrkVersion,
  async run(opts) {
    const wrkOpts = {
      url: opts.url,
      connections: opts.connections,
      threads: opts.threads,
      duration: opts.duration,
      latency: true,
      pinCores: opts.pinCores ?? null,
      requestTimeout: opts.requestTimeout ?? '10s',
    };
    if (opts.runId && needsGeneratedScript(opts.scenario)) {
      wrkOpts.scriptPath = writeGeneratedScript(opts.scenario, opts.runId);
    }
    const res = await runWrk(wrkOpts);
    return { driver: 'wrk', ...res };
  },
});
