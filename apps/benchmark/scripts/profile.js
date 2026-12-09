#!/usr/bin/env node
import { join } from 'node:path';

import { parseProfileArgs } from '../src/cli/profile-args.js';
import { parseArgs } from '../src/core/args.js';
import { logError, logHeader, logResult, log } from '../src/core/logging.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { timestamp } from '../src/core/time.js';
import { runtimeForServerFile } from '../src/exec/runtimes.js';
import { runXray } from './xray.mjs';

async function main() {
  const rawArgs = parseArgs();
  let profileArgs;
  try {
    profileArgs = parseProfileArgs(rawArgs);
  } catch (error) {
    logError(error.message);
    process.exit(1);
  }

  const runtime = runtimeForServerFile(profileArgs.server);
  const passes = ['1'];
  if (rawArgs.perf === true) passes.push('2');
  if (profileArgs.cpuProf) passes.push('3');
  passes.push('4');

  const outDir = join(RESULTS_DIR, timestamp(), 'profile');
  logHeader('Isolated Sequential X-Ray Profiling');
  logResult('Scenario', profileArgs.scenario);
  logResult('Server', profileArgs.server);
  logResult('Runtime', runtime);
  logResult('Passes', passes.join(','));

  const res = await runXray({
    rt: runtime,
    scenario: profileArgs.scenario,
    server: profileArgs.server,
    passes: passes.join(','),
    duration: profileArgs.duration,
    connections: profileArgs.connections,
    out: outDir,
  });

  log(`\nIsolated profile written to ${res.outDir}/xray.md`);
}

main().catch((err) => {
  logError(`Profiling failed: ${err.message}`);
  process.exit(1);
});
