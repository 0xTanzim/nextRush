import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { LISTEN_HOST } from '../../catalog/constants.js';
import { hasBinary } from '../../src/core/binary.js';
import { ROOT_DIR } from '../../src/core/paths.js';
import { parseDuration } from '../../src/core/time.js';
import { getFreePort, killProcessGroup, spawnDetached } from '../../src/exec/process-supervisor.js';
import { runWrkLoad } from '../../src/measure/xray-load-runner.js';
import { parsePidstatWait, parseStraceSummary } from '../../src/measure/xray-parsers.js';
import { buildScenarioUrl, commandForRuntime, startIsolatedServer } from './target-launch.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

export function resolvePass5Timings(diagDurationSec) {
  const safe = Number.isFinite(diagDurationSec) ? Math.round(diagDurationSec) : 15;
  const straceSec = Math.max(5, Math.min(safe, 15));
  const pidstatSamples = Math.max(4, Math.min(safe - 1, 14));
  return {
    straceWarmup: '3s',
    straceDuration: `${straceSec}s`,
    pidstatSamples,
    pidstatWrkDuration: `${pidstatSamples + 1}s`,
  };
}

export async function runPass5Os({ target, rt, scenario, connections, threads, diagDuration, pins, outDir, workDir }) {
  const osDir = join(outDir, 'os');
  mkdirSync(osDir, { recursive: true });
  const result = { status: 'OK', strace: null, pidstat: null, hyperfine: null };
  const timings = resolvePass5Timings(parseDuration(diagDuration));

  if (hasBinary('strace')) {
    const port = await getFreePort(LISTEN_HOST);
    const url = buildScenarioUrl(scenario, port);
    const straceOut = join(osDir, 'strace.txt');
    const srv = await startIsolatedServer({ cmd: 'strace', args: ['-f', '-c', '-o', straceOut, commandForRuntime(rt), ...target.baseArgs], port, pinCores: pins.serverPin });
    let loadStats = null;
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: timings.straceWarmup, clientPin: pins.clientPin, workDir, name: 'p5-warm' });
      loadStats = await runWrkLoad({ url, scenario, connections, threads, duration: timings.straceDuration, clientPin: pins.clientPin, workDir, name: 'p5-strace' });
    } finally {
      try { process.kill(srv.child.pid, 'SIGTERM'); await SLEEP(400); } catch {}
      await killProcessGroup(srv.child, 800);
    }
    if (existsSync(straceOut)) result.strace = parseStraceSummary(readFileSync(straceOut, 'utf8'), loadStats?.requests || 0);
  }

  if (hasBinary('pidstat')) {
    const port = await getFreePort(LISTEN_HOST);
    const url = buildScenarioUrl(scenario, port);
    const srv = await startIsolatedServer({ cmd: commandForRuntime(rt), args: target.baseArgs, port, pinCores: pins.serverPin });
    try {
      const pidChild = spawnDetached('pidstat', ['-w', '-p', String(srv.child.pid), '1', String(timings.pidstatSamples)], { stdio: ['ignore', 'pipe', 'ignore'] });
      let pidOut = '';
      pidChild.stdout?.on('data', (d) => { pidOut += d.toString(); });
      await runWrkLoad({ url, scenario, connections, threads, duration: timings.pidstatWrkDuration, clientPin: pins.clientPin, workDir, name: 'p5-pidstat' });
      await new Promise((r) => {
        const t = setTimeout(r, 1500);
        pidChild.once('close', () => { clearTimeout(t); r(); });
      });
      result.pidstat = parsePidstatWait(pidOut);
    } finally {
      await killProcessGroup(srv.child, 600);
    }
  }

  if (hasBinary('hyperfine')) {
    let csEntryPath = join(
      ROOT_DIR,
      'suites/dev-check/entries',
      rt === 'bun' ? 'coldstart-nextrush-bun.ts' : rt === 'deno' ? 'coldstart-nextrush-deno.ts' : 'coldstart-nextrush-node.ts'
    );
    if (rt === 'node' && !existsSync(csEntryPath)) {
      csEntryPath = join(workDir, 'coldstart-nextrush-node.ts');
      writeFileSync(
        csEntryPath,
        `import { createApp } from '${join(ROOT_DIR, '../../packages/core/src/index.ts')}';
import { createRouter } from '${join(ROOT_DIR, '../../packages/router/src/index.ts')}';
import { createHandler } from '${join(ROOT_DIR, '../../packages/adapters/node/src/index.ts')}';
const app = createApp({ router: createRouter() });
for (let i = 0; i < 25; i++) app.get(\`/r\${i}/:id\`, (ctx) => ctx.json({ i, id: ctx.params.id }));
await app.ready();
createHandler(app);
`
      );
    }
    if (existsSync(csEntryPath)) {
      const bundleOut = join(workDir, `coldstart.${rt}.js`);
      const targetName = rt === 'node' ? 'node' : 'bun';
      const built = spawnSync('bun', [join(ROOT_DIR, 'suites/dev-check/lib/build.ts'), csEntryPath, bundleOut, targetName], { encoding: 'utf8' });
      if (built.status === 0) {
        const hfJson = join(osDir, 'hyperfine.json');
        const cmd = rt === 'deno' ? `deno run --allow-all --quiet ${bundleOut}` : `${rt} ${bundleOut}`;
        const hf = spawnSync('hyperfine', ['--warmup', '3', '--runs', '15', '--export-json', hfJson, cmd], { encoding: 'utf8', timeout: 45_000 });
        if (hf.status === 0 && existsSync(hfJson)) {
          const entry = JSON.parse(readFileSync(hfJson, 'utf8'))?.results?.[0];
          if (entry) {
            result.hyperfine = {
              medianMs: Math.round(entry.median * 10000) / 10,
              meanMs: Math.round(entry.mean * 10000) / 10,
              stddevMs: entry.stddev ? Math.round(entry.stddev * 10000) / 10 : null,
              runs: entry.times?.length || 15,
            };
          }
        }
      }
    }
  }

  if (!result.strace && !result.pidstat && !result.hyperfine) result.status = 'UNAVAILABLE';
  return result;
}
