import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { LISTEN_HOST, NODE_SERVER_FLAGS } from '../../catalog/constants.js';
import { ROOT_DIR, SERVERS_DIR } from '../../src/core/paths.js';
import { wrapWithSystemdUserScope } from '../../src/exec/cgroup-v2.js';
import { wrapWithTaskset } from '../../src/exec/pinning.js';
import { killProcessGroup, raceReady, spawnDetached } from '../../src/exec/process-supervisor.js';

export function commandForRuntime(rt) {
  if (rt === 'node' || rt === 'bun' || rt === 'deno') return rt;
  throw new Error(`Unsupported runtime "${rt}". Use node, bun, or deno.`);
}

export function buildScenarioUrl(scenario, port) {
  return `http://${LISTEN_HOST}:${port}${scenario.path}`;
}

export function resolveTargetLaunch(rt, { serverRel, entry, built = false }, tmpWorkDir) {
  if (entry) {
    const buildScript = join(ROOT_DIR, 'suites/dev-check/lib/build.ts');
    const entryPath = join(ROOT_DIR, 'suites/dev-check/entries', `${entry}.ts`);
    const target = rt === 'node' ? 'node' : 'bun';
    const outFile = join(tmpWorkDir, `${entry}.${target}.js`);
    const bArgs = [buildScript, entryPath, outFile, target, '--no-minify'];
    if (built) bArgs.push('--built');
    const b = spawnSync('bun', bArgs, { encoding: 'utf8', timeout: 30_000 });
    if (b.status !== 0) {
      throw new Error(`Failed to bundle entry ${entry}: ${b.stderr || b.stdout}`);
    }
    return {
      mode: 'entry',
      entry,
      file: outFile,
      baseArgs: rt === 'deno' ? ['run', '--allow-all', '--quiet', outFile] : rt === 'node' ? [...NODE_SERVER_FLAGS, outFile] : [outFile],
    };
  }

  const defaultMap = { node: 'node/nextrush-node.js', bun: 'bun/nextrush-bun.js', deno: 'deno/nextrush-deno.js' };
  const rel = serverRel || defaultMap[rt];
  if (!rel) {
    return resolveTargetLaunch(rt, { entry: 'serve-nextrush' }, tmpWorkDir);
  }
  const serverPath = join(SERVERS_DIR, rel);
  if (!existsSync(serverPath)) {
    throw new Error(`Server file not found: ${serverPath}`);
  }
  const denoConfigPath = join(dirname(serverPath), 'deno.json');
  const denoArgs = existsSync(denoConfigPath)
    ? ['run', '--allow-all', '--quiet', '--config', denoConfigPath, serverPath]
    : ['run', '--allow-all', '--quiet', serverPath];
  return {
    mode: 'catalog-server',
    server: rel,
    file: serverPath,
    baseArgs: rt === 'node' ? [...NODE_SERVER_FLAGS, serverPath] : rt === 'bun' ? ['run', serverPath] : denoArgs,
  };
}

export async function startIsolatedServer({
  cmd,
  args,
  port,
  pinCores,
  env = {},
  cwd = ROOT_DIR,
  collectOutput = false,
  isolateCgroup = false,
}) {
  const pinned = wrapWithTaskset(cmd, args, pinCores, { label: 'Server' });
  const scoped = isolateCgroup
    ? wrapWithSystemdUserScope(pinned.command, pinned.args, {
        scopeUnit: `nextrush-bench-${process.pid}-${Date.now()}`,
      })
    : { wrapped: false, scopeUnit: null, command: pinned.command, args: pinned.args };
  let stderr = '';
  let stdout = '';
  const child = spawnDetached(scoped.command, scoped.args, {
    cwd,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr?.on('data', (d) => {
    const s = d.toString();
    stderr = collectOutput ? stderr + s : (stderr + s).slice(-32_768);
  });
  child.stdout?.on('data', (d) => {
    const s = d.toString();
    stdout = collectOutput ? stdout + s : (stdout + s).slice(-16_384);
  });
  try {
    await raceReady({
      child,
      url: `http://${LISTEN_HOST}:${port}/`,
      timeoutMs: 12_000,
      pollIntervalMs: 80,
      getStderr: () => stderr,
    });
  } catch (err) {
    await killProcessGroup(child, 500);
    throw err;
  }
  return {
    child,
    scopeUnit: scoped.scopeUnit,
    cgroupWrapped: scoped.wrapped,
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}
