#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { parseArgs } from '../src/core/args.js';
import { hasBinary } from '../src/core/binary.js';
import { RESULTS_DIR, ROOT_DIR } from '../src/core/paths.js';
import { timestamp } from '../src/core/time.js';
import { acquireRunLease } from '../src/exec/run-lease.js';

const args = parseArgs();
if (args.help) {
  console.log(`Usage: node scripts/startup-hyperfine.mjs [--rt bun|node|deno] [--warmup 5] [--runs 30] [--out dir]`);
  process.exit(0);
}

if (!hasBinary('hyperfine')) {
  console.error('hyperfine binary not found in PATH.');
  process.exit(4);
}

const rt = typeof args.rt === 'string' ? args.rt : 'bun';
const warmup = String(args.warmup ?? '5');
const runs = String(args.runs ?? '30');
const outDir = typeof args.out === 'string' ? resolve(args.out) : join(RESULTS_DIR, `startup-${timestamp()}`);
if (typeof args.out === 'string' && existsSync(outDir) && args.overwrite !== true && readdirSync(outDir).length > 0) {
  console.error(`Output directory ${outDir} is not empty. Pass --overwrite to reuse it.`);
  process.exit(2);
}
const lease = acquireRunLease({ runId: `startup-hyperfine-${process.pid}-${Date.now()}`, outputDir: outDir });
mkdirSync(outDir, { recursive: true });
const workDir = mkdtempSync(join(tmpdir(), 'nextrush-hf-'));

try {
  const buildScript = join(ROOT_DIR, 'suites/dev-check/lib/build.ts');
  const entries = rt === 'bun'
    ? [
        ['nextrush-bun-n1000', 'coldstart-nextrush-bun.ts', 'bun'],
        ['hono-n1000', 'coldstart-hono.ts', 'bun'],
        ['elysia-n1000', 'coldstart-elysia.ts', 'bun'],
      ]
    : rt === 'deno'
      ? [
          ['nextrush-deno-n1000', 'coldstart-nextrush-deno.ts', 'bun'],
          ['hono-n1000', 'coldstart-hono.ts', 'bun'],
        ]
      : [
          ['nextrush-node-hello', 'hello-nextrush-node.ts', 'node'],
          ['hono-node-hello', 'hello-hono-node.ts', 'node'],
          ['fastify-node-hello', 'hello-fastify.ts', 'node'],
        ];

  let cmds = [];
  if (rt === 'node') {
    const nextrushCold = join(workDir, 'coldstart-nextrush-node.ts');
    writeFileSync(
      nextrushCold,
      `import { createApp } from '${join(ROOT_DIR, '../../packages/core/src/index.ts')}';
import { createRouter } from '${join(ROOT_DIR, '../../packages/router/src/index.ts')}';
import { createHandler } from '${join(ROOT_DIR, '../../packages/adapters/node/src/index.ts')}';
const app = createApp({ router: createRouter() });
for (let i = 0; i < 25; i++) app.get(\`/r\${i}/:id\`, (ctx) => ctx.json({ i, id: ctx.params.id }));
await app.ready();
createHandler(app);
`
    );
    const outFile = join(workDir, 'nextrush-node-n25.js');
    const b = spawnSync('bun', [buildScript, nextrushCold, outFile, 'node'], { encoding: 'utf8', timeout: 30_000 });
    if (b.status !== 0) throw new Error(`Failed bundling nextrush-node-n25: ${b.stderr || b.stdout}`);
    cmds.push('-n', 'nextrush-node-n25', `node ${outFile}`);
  } else {
    for (const [label, file, target] of entries) {
      const src = join(ROOT_DIR, 'suites/dev-check/entries', file);
      if (!existsSync(src)) continue;
      const outFile = join(workDir, `${label}.js`);
      const b = spawnSync('bun', [buildScript, src, outFile, target], { encoding: 'utf8', timeout: 30_000 });
      if (b.status !== 0) throw new Error(`Failed bundling ${label}: ${b.stderr || b.stdout}`);
      const runCmd = rt === 'deno' ? `deno run --allow-all --quiet ${outFile}` : `${rt} ${outFile}`;
      cmds.push('-n', label, runCmd);
    }
  }

  const hfJson = join(outDir, 'hyperfine-startup.json');
  const hfMd = join(outDir, 'hyperfine-startup.md');
  const res = spawnSync(
    'hyperfine',
    ['--warmup', warmup, '--runs', runs, '--export-json', hfJson, '--export-markdown', hfMd, ...cmds],
    { encoding: 'utf8', stdio: 'inherit' }
  );
  if (res.status !== 0) {
    process.exitCode = res.status ?? 1;
  } else {
    console.log(`\nStartup results written -> ${hfMd}`);
    if (existsSync(hfMd)) console.log(readFileSync(hfMd, 'utf8'));
    writeFileSync(join(outDir, 'meta.json'), JSON.stringify({ runtime: rt, warmup: Number(warmup), runs: Number(runs), timestamp: new Date().toISOString() }, null, 2));
  }
} finally {
  lease.release();
  rmSync(workDir, { recursive: true, force: true });
}
