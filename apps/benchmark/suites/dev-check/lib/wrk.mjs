import { buildWrkPostScript, parseWrkOutput } from '../../../src/drivers/wrk.js';

export const WIRE_POST_BODY = `{"name":"${'x'.repeat(1013)}"}`;

export function wrkArgs({ url, threads = 2, connections = 64, duration = '3s', latency = false, script }) {
  const args = ['-t', String(threads), '-c', String(connections), '-d', duration];
  if (latency) args.push('--latency');
  if (script) args.push('-s', script);
  args.push(url);
  return args;
}

export function parseWrkRps(stdout) {
  return parseWrkOutput(stdout).rps;
}

export function wrkPostScript(body = WIRE_POST_BODY) {
  return buildWrkPostScript({
    body,
    headers: { 'Content-Type': 'application/json' },
  });
}
