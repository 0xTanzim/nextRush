import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '..');
const DEFAULT_CLOUD_DIR = join(REPO_ROOT, 'apps/benchmark/results/cloud-nb-202612080111/results/latest');
const FALLBACK_DIR = join(REPO_ROOT, 'apps/benchmark/results/latest');

const META_BY_FW: Record<string, { short: string; role: 'baseline' | 'target' | 'comparison'; color: string }> = {
  'raw-node': { short: 'Raw', role: 'baseline', color: '#E69F00' },
  'nextrush-v4': { short: 'NextRush', role: 'target', color: '#56B4E9' },
  fastify: { short: 'Fastify', role: 'comparison', color: '#009E73' },
  hono: { short: 'Hono', role: 'comparison', color: '#D55E00' },
  koa: { short: 'Koa', role: 'comparison', color: '#CC79A7' },
  express: { short: 'Express', role: 'comparison', color: '#0072B2' },
};

function resolveBenchDir(argv: string[]): string {
  const flagIdx = argv.indexOf('--bench-dir');
  if (flagIdx !== -1 && argv[flagIdx + 1]) return resolve(REPO_ROOT, argv[flagIdx + 1]);
  return existsSync(join(DEFAULT_CLOUD_DIR, 'scoreboard.json')) ? DEFAULT_CLOUD_DIR : FALLBACK_DIR;
}

function replaceMarkedBlock(content: string, startMarker: string, endMarker: string, replacement: string, filePath: string): string {
  const start = content.indexOf(startMarker);
  const end = content.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing or invalid sync markers (${startMarker} .. ${endMarker}) in ${filePath}`);
  }
  return `${content.slice(0, start + startMarker.length)}\n${replacement.trimEnd()}\n${content.slice(end)}`;
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function main() {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes('--check');
  const benchDir = resolveBenchDir(argv);

  const scoreboard = JSON.parse(readFileSync(join(benchDir, 'scoreboard.json'), 'utf8'));
  const results = JSON.parse(readFileSync(join(benchDir, 'results.json'), 'utf8'));
  const versions: Record<string, string> = results.configuration?.frameworkVersions ?? {};
  const sys = scoreboard.system ?? {};
  const overallRows = scoreboard.overall?.likeForLike?.rows ?? [];
  const conns: number[] = scoreboard.connections ?? [1, 64, 256, 512];
  const primaryConn = conns.includes(512) ? 512 : conns[conns.length - 1];

  const rpsByConn = (conn: number) => {
    const out: Record<string, Array<{ id: string; rps: number; cv: number; p50: string; p99: string; rank: number }>> = {};
    for (const [scId, byC] of Object.entries(scoreboard.rankings ?? {}) as Array<[string, Record<string, any[]>]>) {
      const rows = byC[String(conn)] ?? [];
      if (rows.length > 0) {
        out[scId] = rows.map((row) => ({
          id: row.fwId,
          rps: Math.round(row.rps),
          cv: Number(row.cv ?? 0),
          p50: String(row.p50 ?? '—'),
          p99: String(row.p99 ?? '—'),
          rank: Number(row.rank ?? 0),
        }));
      }
    }
    return out;
  };

  const scalingHello: Record<string, number[]> = {};
  const helloRankings = scoreboard.rankings?.['hello-world'] ?? {};
  for (const fw of scoreboard.frameworks ?? []) {
    scalingHello[fw.id] = conns.map((c) => {
      const row = (helloRankings[String(c)] ?? []).find((r: any) => r.fwId === fw.id);
      return row ? Math.round(row.rps) : 0;
    });
  }

  const generatedData = {
    runMeta: {
      runId: scoreboard.runId,
      timestamp: scoreboard.timestamp,
      tool: sys.toolVersion ?? scoreboard.tool ?? 'wrk 4.2.0',
      node: sys.nodeVersion ?? 'v26.12.1',
      bun: sys.bunVersion ?? 'v1.4.5',
      cpu: `${sys.cpuModel ?? 'Intel Xeon'} · ${sys.cpuCores ?? 16} logical cores`,
      profile: `${scoreboard.profile} · ${results.configuration?.runs ?? 6} runs · ${results.configuration?.duration ?? '15s'} · ${sys.cpuPinning ?? 'pinned'}`,
      timedCells: `${(scoreboard.frameworks?.length ?? 6) * Object.keys(scoreboard.rankings ?? {}).length * conns.length * (results.configuration?.runs ?? 6)} × ${results.configuration?.duration ?? '15s'}`,
      connections: conns.join(' · '),
      frameworksCount: String(scoreboard.frameworks?.length ?? 6),
      scenariosCount: String(Object.keys(scoreboard.rankings ?? {}).length),
      publishable: Boolean(scoreboard.publishable),
      note: 'NextRush v4, Raw Node.js, Fastify, Hono, and Koa recorded 0 socket timeouts; Express recorded 17 socket timeouts in post-json @ 512 connections.',
      frameworkVersions: versions,
    },
    frameworks: (scoreboard.frameworks ?? []).map((fw: any) => ({
      id: fw.id,
      name: fw.name,
      short: META_BY_FW[fw.id]?.short ?? fw.name,
      role: META_BY_FW[fw.id]?.role ?? 'comparison',
      color: META_BY_FW[fw.id]?.color ?? '#8884d8',
      version: versions[fw.id] ?? '',
    })),
    overallScore: overallRows.map((row: any) => ({
      id: row.fwId,
      name: row.name,
      ratio: Number(row.ratio.toFixed(3)),
      lo: Number(row.lo.toFixed(3)),
      hi: Number(row.hi.toFixed(3)),
      points: Number((row.ratio * 100).toFixed(1)),
      max: 100,
      wins: Number(row.wins ?? 0),
      avgRank: Number(row.avgRank ?? row.rank),
      rank: Number(row.rank),
    })),
    conns,
    rps256: rpsByConn(256),
    rps512: rpsByConn(primaryConn),
    scalingHello,
  };

  const scenarioLabels: Record<string, string> = {
    'hello-world': 'Hello World',
    'json-serialize': 'JSON Serialization',
    'route-params': 'Route Parameters',
    'query-string': 'Query Strings',
    'post-json': 'POST JSON',
    'middleware-stack': 'Middleware Stack †',
    'high-params': 'High Params (8)',
  };

  const fwCols = ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'express'];
  const rpsPrimary = generatedData.rps512;

  const cfg = results.configuration ?? {};
  const warmupSummary = `${cfg.warmupDuration ?? '5s'} framework + ${cfg.scenarioWarmupDuration ?? '2s'} per-scenario`;
  const isolationSummary = `Same host · taskset pinned (server ${cfg.pinCores ?? sys.cpuPinning ?? 'pinned'}, ${cfg.threads ?? 6} wrk threads on ${cfg.clientPinCores ?? 'disjoint cores'})`;
  const loadModelSummary = `${cfg.loadModel?.kind ?? 'closed-loop'} (coordinated omission ${cfg.loadModel?.coordinatedOmissionCorrected ? 'corrected' : 'not corrected'}) · GC tracing ${cfg.traceGc ? 'on' : 'off'}`;

  const parseMs = (s: string) => {
    const n = Number.parseFloat(s);
    return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
  };

  const readmeBlock = `### Headline scoreboard

6 like-for-like scenarios × 3 concurrency levels × 6 frameworks. Geometric mean throughput ratio vs Raw Node.js baseline (1.000) with 95% bootstrap CI.

| Rank | Framework | Version | Ratio (vs Raw Node) | 95% CI |
| ---- | --------- | ------- | ------------------- | ------ |
${generatedData.overallScore
  .map((row: any) => {
    const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : String(row.rank);
    const name = row.id === 'nextrush-v4' || row.id === 'raw-node' ? `**${row.name}**` : row.name;
    return `| ${medal} | ${name} | \`${versions[row.id] ?? '—'}\` | **${row.ratio.toFixed(3)}** | ${row.lo.toFixed(3)}–${row.hi.toFixed(3)} |`;
  })
  .join('\n')}

### Throughput @ ${primaryConn} connections (req/s)

Mean of ${cfg.runs ?? 6} runs · **wrk** · ${cfg.warmupDuration ?? '5s'}+${cfg.scenarioWarmupDuration ?? '2s'} warm-up · CPU-pinned (server \`${cfg.pinCores ?? sys.cpuPinning ?? 'pinned'}\`, client \`${cfg.clientPinCores ?? 'disjoint'}\`). **Bold** = fastest framework in row.

| Scenario | Raw Node | NextRush v4 | Fastify | Hono | Express |
| -------- | -------- | ----------- | ------- | ---- | ------- |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.rps]));
    const bestFw = Math.max(...fwCols.filter((c) => c !== 'raw-node').map((c) => map[c] ?? 0));
    const cell = (c: string) => {
      const val = fmtInt(map[c] ?? 0);
      return c !== 'raw-node' && (map[c] ?? 0) === bestFw ? `**${val}**` : c === 'raw-node' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

### p99 Latency @ ${primaryConn} connections (ms)

Median of ${cfg.runs ?? 6} runs' p99 (closed-loop \`wrk\`; lower is better). **Bold** = lowest framework p99 in row.

| Scenario | Raw Node | NextRush v4 | Fastify | Hono | Express |
| -------- | -------- | ----------- | ------- | ---- | ------- |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.p99]));
    const bestFw = Math.min(...fwCols.filter((c) => c !== 'raw-node').map((c) => parseMs(map[c] ?? '—')));
    const cell = (c: string) => {
      const val = map[c] ?? '—';
      return c !== 'raw-node' && parseMs(val) === bestFw ? `**${val}**` : c === 'raw-node' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

> **Full interactive dashboard** (heatmap, scenario explorer, scaling charts, methodology):
> **[Benchmarks on the docs site](https://0xtanzim.github.io/nextRush/docs/getting-started/benchmarking)** ·
> [suite source](./apps/benchmark) · [suite README](./apps/benchmark/README.md)

<details>
<summary><strong>Measurement environment (${scoreboard.runId})</strong></summary>

<br>

| | |
| --- | --- |
| **Run ID** | \`${scoreboard.runId}\` |
| **Tool** | ${generatedData.runMeta.tool} (process-isolated C client) |
| **Profile** | \`${scoreboard.profile}\` · ${cfg.duration ?? '15s'} · ${cfg.runs ?? 6} runs · connections ${conns.join(' · ')} · order ${cfg.positionControl ?? 'rotated'} |
| **Warm-up** | ${warmupSummary} |
| **Load & CPU Isolation** | ${isolationSummary} |
| **Load Model & GC** | ${loadModelSummary} |
| **Node** | ${generatedData.runMeta.node} |
| **CPU** | ${sys.cpuModel ?? 'Intel Xeon'} · ${sys.cpuCores ?? 16} logical cores |
| **Timed cells** | ${generatedData.runMeta.timedCells} |
| **Frameworks** | Raw Node · NextRush v4 (\`${versions['nextrush-v4'] ?? 'workspace'}\`) · Fastify ${versions.fastify ?? ''} · Hono ${versions.hono ?? ''} · Koa ${versions.koa ?? ''} · Express ${versions.express ?? ''} |
| **Note** | ${generatedData.runMeta.note} |

Absolute RPS is machine-specific (loopback, AWS EC2). Use **relative rankings on identical hardware** — re-run the suite on your box before capacity planning.

</details>`;

  const mdxCalloutAndTable = `<Callout type="info" title="Latest Cloud Run (${scoreboard.runId} · AWS c8i.4xlarge)">
  Measured on \`${sys.cpuModel ?? 'Intel Xeon'}\` (${sys.cpuCores ?? 16} logical cores, Node ${generatedData.runMeta.node}, \`wrk 4.2.0\`, ${warmupSummary}, ${isolationSummary}, ${loadModelSummary}). Scoring reports geometric-mean throughput ratio vs Raw Node.js baseline (\`1.000\`) with 95% bootstrap confidence intervals. ${generatedData.runMeta.note}
</Callout>

<BenchmarkDashboard />

## How to read the scoreboard

The headline number is the **geometric mean throughput ratio** relative to the Raw Node.js baseline (\`1.000\`) over 6 like-for-like scenarios across 64, 256, and 512 connections:

| Rank | Framework | Version | Ratio (vs Raw Node) | 95% CI | Role |
| ---- | --------- | ------- | ------------------- | ------ | ---- |
${generatedData.overallScore
  .map((row: any) => {
    const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : String(row.rank);
    const role = META_BY_FW[row.id]?.role ?? 'comparison';
    return `| ${medal} | **${row.name}** | \`${versions[row.id] ?? '—'}\` | **${row.ratio.toFixed(3)}** | ${row.lo.toFixed(3)}–${row.hi.toFixed(3)} | ${role} |`;
  })
  .join('\n')}

## Summary table @ ${primaryConn} connections

Requests per second (mean of ${results.configuration?.runs ?? 6} runs). **Bold** = fastest framework in row. \`†\` = idiomatic (not in headline score).

| Scenario | Raw Node | NextRush v4 | Fastify | Hono | Koa | Express |
| -------- | -------- | ----------- | ------- | ---- | --- | ------- |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const cols = ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'koa', 'express'];
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.rps]));
    const bestFw = Math.max(...cols.filter((c) => c !== 'raw-node').map((c) => map[c] ?? 0));
    const cell = (c: string) => {
      const val = fmtInt(map[c] ?? 0);
      return c !== 'raw-node' && (map[c] ?? 0) === bestFw ? `**${val}**` : c === 'raw-node' ? `**${val}**` : val;
    };
    return `| ${label} | ${cols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

## p99 Latency @ ${primaryConn} connections (ms)

Median of ${cfg.runs ?? 6} runs' p99 (closed-loop \`wrk\`; lower is better). **Bold** = lowest framework p99 in row.

| Scenario | Raw Node | NextRush v4 | Fastify | Hono | Koa | Express |
| -------- | -------- | ----------- | ------- | ---- | --- | ------- |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const cols = ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'koa', 'express'];
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.p99]));
    const bestFw = Math.min(...cols.filter((c) => c !== 'raw-node').map((c) => parseMs(map[c] ?? '—')));
    const cell = (c: string) => {
      const val = map[c] ?? '—';
      return c !== 'raw-node' && parseMs(val) === bestFw ? `**${val}**` : c === 'raw-node' ? `**${val}**` : val;
    };
    return `| ${label} | ${cols.map(cell).join(' | ')} |`;
  })
  .join('\n')}`;

  const targets: Array<{ path: string; next: string }> = [
    {
      path: join(REPO_ROOT, 'apps/website/src/data/benchmark-data.generated.json'),
      next: `${JSON.stringify(generatedData, null, 2)}\n`,
    },
    {
      path: join(REPO_ROOT, 'README.md'),
      next: replaceMarkedBlock(
        readFileSync(join(REPO_ROOT, 'README.md'), 'utf8'),
        '<!-- SYNC:BENCHMARK:START -->',
        '<!-- SYNC:BENCHMARK:END -->',
        readmeBlock,
        'README.md'
      ),
    },
    {
      path: join(REPO_ROOT, 'apps/website/content/docs/getting-started/benchmarking.mdx'),
      next: replaceMarkedBlock(
        readFileSync(join(REPO_ROOT, 'apps/website/content/docs/getting-started/benchmarking.mdx'), 'utf8'),
        '{/* SYNC:BENCHMARK:START */}',
        '{/* SYNC:BENCHMARK:END */}',
        mdxCalloutAndTable,
        'apps/website/content/docs/getting-started/benchmarking.mdx'
      ),
    },
  ];

  const stale: string[] = [];
  for (const t of targets) {
    const prev = existsSync(t.path) ? readFileSync(t.path, 'utf8') : '';
    if (prev !== t.next) {
      stale.push(t.path);
      if (!checkOnly) {
        mkdirSync(dirname(t.path), { recursive: true });
        writeFileSync(t.path, t.next, 'utf8');
      }
    }
  }

  if (checkOnly && stale.length > 0) {
    console.error(`Docs are out of sync (${stale.length} file(s)): ${stale.join(', ')}. Run: pnpm docs:sync`);
    process.exit(1);
  }
  console.log(checkOnly ? 'Docs sync check passed (all targets up to date).' : `Synced ${targets.length} target(s) (${stale.length} updated).`);
}

main();
