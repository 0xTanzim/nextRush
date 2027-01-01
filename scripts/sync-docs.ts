#!/usr/bin/env bun
/// <reference types="node" />
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = join(REPO_ROOT, 'apps/website/src/data/benchmark-v5.generated.json');
const README_PATH = join(REPO_ROOT, 'README.md');
const BENCH_INDEX_MDX = join(REPO_ROOT, 'apps/website/content/docs/benchmarks/index.mdx');

interface OverallRow {
  id: string;
  name: string;
  short: string;
  ratio: number;
  lo: number;
  hi: number;
  wins: number;
  rank: number;
}

interface SuiteData {
  id: string;
  label: string;
  runId: string;
  durationSec: number;
  runsPerCell: number;
  connections: number[];
  overall: OverallRow[];
}

interface V5Dataset {
  schemaVersion: number;
  archiveDir: string;
  rawBundle: { filename: string; sizeMb: number; sha256: string };
  nextrushSuites: Record<string, SuiteData>;
  fastifySuite: {
    meta: { tool: string };
    get: { rank: number; id: string; rps: number; p99Ms: number; errs: number }[];
    post: { rank: number; id: string; rps: number; p99Ms: number; errs: number }[];
  };
  saltyaomSuite: {
    meta: { totalTargets: number };
    rows: {
      id: string;
      runtime: string;
      geomean: number;
      ping: number;
      memAfterMb: number;
      startupMs: number;
      bundleKb: number | null;
    }[];
  };
}

function fmtRps(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function extractMarkedBlock(
  content: string,
  startMarker: string,
  endMarker: string,
  filePath: string,
): string {
  const start = content.indexOf(startMarker);
  const end = content.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing or invalid sync markers (${startMarker} .. ${endMarker}) in ${filePath}`);
  }
  const inner = content.slice(start + startMarker.length, end).trim();
  if (inner.length === 0) {
    throw new Error(`Empty sync block (${startMarker} .. ${endMarker}) in ${filePath}`);
  }
  return inner;
}

function replaceMarkedBlock(
  content: string,
  startMarker: string,
  endMarker: string,
  replacement: string,
  filePath: string,
): string {
  const start = content.indexOf(startMarker);
  const end = content.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing or invalid sync markers (${startMarker} .. ${endMarker}) in ${filePath}`);
  }
  return `${content.slice(0, start + startMarker.length)}\n${replacement.trimEnd()}\n${content.slice(end)}`;
}

function renderReadmeBlock(data: V5Dataset): string {
  const bunFn = data.nextrushSuites['bun-fn'];
  const bunCls = data.nextrushSuites['bun-class'];
  const nodeFn = data.nextrushSuites['node-fn'];
  const nodeCls = data.nextrushSuites['node-class'];
  const bunStress = data.nextrushSuites['bun-stress'];
  const nodeStress = data.nextrushSuites['node-stress'];

  const ratioOf = (suite: SuiteData, id: string) =>
    suite.overall.find((r) => r.id === id)?.ratio.toFixed(3) ?? 'n/a';
  const ciOf = (suite: SuiteData, id: string) => {
    const row = suite.overall.find((r) => r.id === id);
    return row ? `${row.lo.toFixed(3)}-${row.hi.toFixed(3)}` : 'n/a';
  };

  const fGetCls = data.fastifySuite.get.find((r) => r.id === 'nextrush-class');
  const fGetFn = data.fastifySuite.get.find((r) => r.id === 'nextrush');
  const fGetFastify = data.fastifySuite.get.find((r) => r.id === 'fastify');
  const fPostCls = data.fastifySuite.post.find((r) => r.id === 'nextrush-class');
  const fPostFastify = data.fastifySuite.post.find((r) => r.id === 'fastify');

  const sNodeFn = data.saltyaomSuite.rows.find((r) => r.runtime === 'node' && r.id === 'nextrush');
  const sNodeCls = data.saltyaomSuite.rows.find(
    (r) => r.runtime === 'node' && r.id === 'nextrush-class',
  );
  const sNodeNest = data.saltyaomSuite.rows.find((r) => r.runtime === 'node' && r.id === 'nest');
  const sBunFn = data.saltyaomSuite.rows.find((r) => r.runtime === 'bun' && r.id === 'nextrush');
  const sBunHono = data.saltyaomSuite.rows.find((r) => r.runtime === 'bun' && r.id === 'hono');

  const nodeClsNr = nodeCls.overall.find((r) => r.id === 'nextrush-node-class');
  const nodeClsNest = nodeCls.overall.find((r) => r.id === 'nestjs-node');
  if (!nodeClsNr || !nodeClsNest) {
    throw new Error('Missing node-class rows required for NestJS speedup calculation.');
  }
  const nestSpeedupNode = nodeClsNr.ratio / nodeClsNest.ratio;
  if (!sNodeCls || !sNodeNest) {
    throw new Error('Missing SaltyAom node rows required for NestJS speedup calculation.');
  }
  const nestSpeedupSalty = (sNodeCls.geomean / sNodeNest.geomean).toFixed(2);
  const bunStressFn = bunStress.overall.find((r) => r.id === 'nextrush-bun');
  if (!bunStressFn) {
    throw new Error('Missing nextrush-bun row in bun-stress suite.');
  }
  const bunStressFwRank = bunStress.overall.filter((r) => r.id !== 'raw-bun').indexOf(bunStressFn) + 1;
  const bunStressBadge = `(#${String(bunStressFwRank)} fw, ${String(bunStressFn.wins)} wins)`;
  const formatProfile = (s: SuiteData) => `\`${String(s.runsPerCell)}×${String(s.durationSec)}s\` · \`${s.connections.join('c, ')}c\``;

  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-benchmarks-light.svg" />
  <img alt="NextRush v5 two-machine benchmark summary across Bun and Node.js Release and Stress suites" src="./docs/assets/readme-benchmarks-light.svg" width="100%" />
</picture>

<br />

### NextRush v5 Two-Machine Suite (\`oha 1.17.0\` · AWS \`c8i.2xlarge\`)

Client and server run on separate 8-vCPU instances (pipelining \`1\`, parity-validated before timing). Scores are geometric mean throughput ratios vs the bare runtime baseline (\`1.000\`).

| Suite | Profile & Connections | Run Scope | NextRush & Competitors (Geomean Ratio) |
| --- | --- | --- | --- |
| **Bun Functional** | \`release\` ${formatProfile(bunFn)} | Functional vs Elysia/Hono | Elysia \`${ratioOf(bunFn, 'elysia-bun')}\` · Raw \`1.000\` · **NextRush Fn \`${ratioOf(bunFn, 'nextrush-bun')}\`** _(${ciOf(bunFn, 'nextrush-bun')})_ · Hono \`${ratioOf(bunFn, 'hono-bun')}\` |
| **Bun Class / DI** | \`release\` ${formatProfile(bunCls)} | Fn + Class/DI vs Hono | Raw \`1.000\` · **NextRush Fn \`${ratioOf(bunCls, 'nextrush-bun')}\`** · **Class/DI \`${ratioOf(bunCls, 'nextrush-bun-class')}\`** _(${ciOf(bunCls, 'nextrush-bun-class')})_ · Hono \`${ratioOf(bunCls, 'hono-bun')}\` |
| **Bun Stress** | \`stress\` ${formatProfile(bunStress)} | All 5 targets | Raw \`1.000\` · **NextRush Fn \`${ratioOf(bunStress, 'nextrush-bun')}\`** _${bunStressBadge}_ · **Class/DI \`${ratioOf(bunStress, 'nextrush-bun-class')}\`** · Elysia \`${ratioOf(bunStress, 'elysia-bun')}\` · Hono \`${ratioOf(bunStress, 'hono-bun')}\` |
| **Node Functional** | \`release\` ${formatProfile(nodeFn)} | Functional vs Fastify/Hono | Raw \`1.000\` · Fastify \`${ratioOf(nodeFn, 'fastify')}\` · **NextRush Fn \`${ratioOf(nodeFn, 'nextrush-node')}\`** _(${ciOf(nodeFn, 'nextrush-node')})_ · Hono \`${ratioOf(nodeFn, 'hono')}\` |
| **Node Class / DI** | \`release\` ${formatProfile(nodeCls)} | Fn + Class/DI vs NestJS 12 | Raw \`1.000\` · **NextRush Fn \`${ratioOf(nodeCls, 'nextrush-node')}\`** · **Class/DI \`${ratioOf(nodeCls, 'nextrush-node-class')}\`** _(${ciOf(nodeCls, 'nextrush-node-class')})_ · NestJS 12 \`${ratioOf(nodeCls, 'nestjs-node')}\` (**${nestSpeedupNode.toFixed(2)}×** faster) |
| **Node Stress** | \`stress\` ${formatProfile(nodeStress)} | All 5 targets | Raw \`1.000\` · Fastify \`${ratioOf(nodeStress, 'fastify')}\` · **NextRush Fn \`${ratioOf(nodeStress, 'nextrush-node')}\`** · **Class/DI \`${ratioOf(nodeStress, 'nextrush-node-class')}\`** · Hono \`${ratioOf(nodeStress, 'hono')}\` |

### Independent Community Suites (Single-Machine \`c8i.2xlarge\`)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-community-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-community-light.svg" />
  <img alt="Independent community benchmark highlights for fastify/benchmarks and SaltyAom suites" src="./docs/assets/readme-community-light.svg" width="100%" />
</picture>

<br />

| Upstream Suite | Tool & Topology | Workload | Result |
| --- | --- | --- | --- |
| **\`fastify/benchmarks\`** ([repo](https://github.com/fastify/benchmarks) · [results](https://nextrush.dev/docs/benchmarks/fastify-suite)) | \`autocannon -c 100 -p 10 -d 40\` · Node | \`GET /\` (25 targets) | **#1 full \`nextrush-class\` (${fGetCls ? fmtRps(fGetCls.rps) : ''} req/s, p99 ${String(fGetCls?.p99Ms ?? '')}ms)** · **#2 full \`nextrush\` (${fGetFn ? fmtRps(fGetFn.rps) : ''} req/s)** · \`fastify\` (${fGetFastify ? fmtRps(fGetFastify.rps) : ''} req/s) |
| **\`fastify/benchmarks\`** ([repo](https://github.com/fastify/benchmarks) · [results](https://nextrush.dev/docs/benchmarks/fastify-suite)) | \`autocannon -c 100 -p 10 -d 40\` · Node | \`POST /\` Echo (10 targets) | **#2 overall \`nextrush-class\` (${fPostCls ? fmtRps(fPostCls.rps) : ''} req/s, p99 ${String(fPostCls?.p99Ms ?? '')}ms)** · \`fastify\` (${fPostFastify ? fmtRps(fPostFastify.rps) : ''} req/s) |
| **\`SaltyAom Mode 1\`** ([repo](https://github.com/SaltyAom/bun-http-framework-benchmark) · [results](https://nextrush.dev/docs/benchmarks/saltyaom-suite)) | \`bombardier v1.2.6\` · 32/32 verified | Node (15 targets) | **\`nextrush\` ${sNodeFn ? fmtRps(sNodeFn.geomean) : ''}** geomean (**lowest RSS of 15 Node: ${String(sNodeFn?.memAfterMb ?? '')} MB**) · **\`nextrush-class\` ${fmtRps(sNodeCls.geomean)}** (**${nestSpeedupSalty}×** vs \`nest\` ${fmtRps(sNodeNest.geomean)}) |
| **\`SaltyAom Mode 1\`** ([repo](https://github.com/SaltyAom/bun-http-framework-benchmark) · [results](https://nextrush.dev/docs/benchmarks/saltyaom-suite)) | \`bombardier v1.2.6\` · 32/32 verified | Bun (11 targets) | **\`nextrush\` ${sBunFn ? fmtRps(sBunFn.geomean) : ''}** geomean (Ping ${sBunFn ? fmtRps(sBunFn.ping) : ''}), ahead of \`hono\` (${sBunHono ? fmtRps(sBunHono.geomean) : ''}) |

> Single-machine loopback RPS is never mixed with two-machine \`oha\` ratios above.
> Explore every workload interactively at **[nextrush.dev/docs/benchmarks](https://nextrush.dev/docs/benchmarks)** · [archive manifest](./${data.archiveDir}/MANIFEST.md) · [harness source](./apps/benchmark).`;
}

function validateData(data: V5Dataset): void {
  const requiredSuites = ['bun-fn', 'bun-class', 'node-fn', 'node-class', 'bun-stress', 'node-stress'];
  for (const key of requiredSuites) {
    const suite = data.nextrushSuites[key] as SuiteData | undefined;
    if (!suite || !Array.isArray(suite.overall) || suite.overall.length === 0) {
      throw new Error(`Invalid or missing suite "${key}" in ${DATA_PATH}`);
    }
  }
  if (!Array.isArray(data.fastifySuite.get) || data.fastifySuite.get.length === 0) {
    throw new Error(`Invalid or empty fastifySuite in ${DATA_PATH}`);
  }
  if (!Array.isArray(data.saltyaomSuite.rows) || data.saltyaomSuite.rows.length === 0) {
    throw new Error(`Invalid or empty saltyaomSuite in ${DATA_PATH}`);
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes('--check');

  const benchFlagIdx = argv.indexOf('--bench-dir');
  if (benchFlagIdx !== -1 && argv[benchFlagIdx + 1]) {
    const explicitPath = resolve(REPO_ROOT, argv[benchFlagIdx + 1], 'scoreboard.json');
    try {
      readFileSync(explicitPath, 'utf8');
    } catch {
      console.error(`Explicit --bench-dir missing scoreboard.json: ${explicitPath}`);
      process.exit(1);
    }
  }

  let data: V5Dataset;
  try {
    data = JSON.parse(readFileSync(DATA_PATH, 'utf8')) as V5Dataset;
    validateData(data);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const nextReadmeBlock = renderReadmeBlock(data);
  const currentReadme = readFileSync(README_PATH, 'utf8');
  const nextReadme = replaceMarkedBlock(
    currentReadme,
    '<!-- SYNC:BENCHMARK:START -->',
    '<!-- SYNC:BENCHMARK:END -->',
    nextReadmeBlock,
    'README.md',
  );

  const mdxContent = readFileSync(BENCH_INDEX_MDX, 'utf8');
  const mdxBlock = extractMarkedBlock(
    mdxContent,
    '{/* SYNC:BENCHMARK:START */}',
    '{/* SYNC:BENCHMARK:END */}',
    'apps/website/content/docs/benchmarks/index.mdx',
  );
  if (!mdxBlock.includes('<NextRushSuiteExplorer')) {
    console.error(
      'Missing <NextRushSuiteExplorer /> inside SYNC:BENCHMARK markers in apps/website/content/docs/benchmarks/index.mdx',
    );
    process.exit(1);
  }

  if (checkOnly) {
    const currentReadmeBlock = extractMarkedBlock(
      currentReadme,
      '<!-- SYNC:BENCHMARK:START -->',
      '<!-- SYNC:BENCHMARK:END -->',
      'README.md',
    );
    if (currentReadmeBlock !== nextReadmeBlock.trim()) {
      console.error('README.md benchmark block is out of sync with benchmark-v5.generated.json. Run: bun scripts/sync-docs.ts');
      process.exit(1);
    }
    console.log('Docs sync check passed (v5 benchmark dataset, README.md, and docs markers verified).');
    return;
  }

  if (currentReadme !== nextReadme) {
    writeFileSync(README_PATH, nextReadme, 'utf8');
    console.log('Synced README.md benchmark block from benchmark-v5.generated.json.');
  } else {
    console.log('README.md benchmark block already up to date.');
  }
}

main();
