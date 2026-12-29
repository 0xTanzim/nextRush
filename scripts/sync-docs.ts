import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '..');
const DEFAULT_CLOUD_DIR = join(REPO_ROOT, 'apps/benchmark/results/cloud-nb-202612080111/results/latest');
const FALLBACK_DIR = join(REPO_ROOT, 'apps/benchmark/results/latest');

const META_BY_FW: Record<string, { short: string; role: 'baseline' | 'target' | 'comparison'; color: string }> = {
  'raw-node': { short: 'Raw Node', role: 'baseline', color: '#E69F00' },
  'nextrush-v4': { short: 'NextRush', role: 'target', color: '#56B4E9' },
  'nextrush-v4-class': { short: 'NextRush Class', role: 'target', color: '#2B8CBE' },
  'nestjs-node': { short: 'NestJS 12', role: 'comparison', color: '#E0234E' },
  fastify: { short: 'Fastify', role: 'comparison', color: '#009E73' },
  hono: { short: 'Hono', role: 'comparison', color: '#D55E00' },
  'elysia-node': { short: 'Elysia (Node)', role: 'comparison', color: '#A855F7' },
  koa: { short: 'Koa', role: 'comparison', color: '#CC79A7' },
  express: { short: 'Express', role: 'comparison', color: '#0072B2' },
  'raw-bun': { short: 'Raw Bun', role: 'baseline', color: '#E69F00' },
  'nextrush-bun': { short: 'NextRush (Bun)', role: 'target', color: '#56B4E9' },
  'nextrush-bun-class': { short: 'NextRush Class (Bun)', role: 'target', color: '#2B8CBE' },
  'elysia-bun': { short: 'Elysia (Bun)', role: 'comparison', color: '#A855F7' },
  'hono-bun': { short: 'Hono (Bun)', role: 'comparison', color: '#D55E00' },
};

function loadBenchScoreboard(argv: string[]): { benchDir: string; scoreboard: Record<string, any> } | null {
  const flagIdx = argv.indexOf('--bench-dir');
  if (flagIdx !== -1 && argv[flagIdx + 1]) {
    const benchDir = resolve(REPO_ROOT, argv[flagIdx + 1]);
    return { benchDir, scoreboard: JSON.parse(readFileSync(join(benchDir, 'scoreboard.json'), 'utf8')) };
  }
  try {
    const raw = readFileSync(join(DEFAULT_CLOUD_DIR, 'scoreboard.json'), 'utf8');
    return { benchDir: DEFAULT_CLOUD_DIR, scoreboard: JSON.parse(raw) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  try {
    const raw = readFileSync(join(FALLBACK_DIR, 'scoreboard.json'), 'utf8');
    return { benchDir: FALLBACK_DIR, scoreboard: JSON.parse(raw) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    if (argv.includes('--check')) return null;
    throw new Error(
      `No benchmark scoreboard found at ${DEFAULT_CLOUD_DIR} or ${FALLBACK_DIR}. Run a benchmark or pass --bench-dir <path>.`,
    );
  }
}

function extractMarkedBlock(content: string, startMarker: string, endMarker: string, filePath: string): string {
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

function assertBlockMatchesGeneratedData(
  block: string,
  filePath: string,
  runId: string,
  overallScore: Array<{ name: string; ratio: number; lo: number; hi: number }>,
): void {
  if (runId && !block.includes(runId)) {
    throw new Error(`Stale sync block in ${filePath}: missing runId "${runId}" from benchmark-data.generated.json`);
  }
  for (const row of overallScore) {
    const ratioText = row.ratio.toFixed(3);
    const ciText = `${row.lo.toFixed(3)}-${row.hi.toFixed(3)}`;
    if (!block.includes(row.name) || !block.includes(ratioText) || !block.includes(ciText)) {
      throw new Error(
        `Stale sync block in ${filePath}: mismatch for "${row.name}" (${ratioText}, ${ciText}) vs benchmark-data.generated.json`,
      );
    }
  }
}

function verifyCommittedTargetsCleanCheckout(): void {
  const dataPath = join(REPO_ROOT, 'apps/website/src/data/benchmark-data.generated.json');
  const parsed = JSON.parse(readFileSync(dataPath, 'utf8')) as {
    runMeta?: { runId?: string };
    overallScore?: Array<{ name: string; ratio: number; lo: number; hi: number }>;
  };
  if (!Array.isArray(parsed.overallScore) || parsed.overallScore.length === 0) {
    throw new Error(`Invalid or empty overallScore in ${dataPath}`);
  }
  const runId = parsed.runMeta?.runId ?? '';
  const readmeBlock = extractMarkedBlock(
    readFileSync(join(REPO_ROOT, 'README.md'), 'utf8'),
    '<!-- SYNC:BENCHMARK:START -->',
    '<!-- SYNC:BENCHMARK:END -->',
    'README.md',
  );
  assertBlockMatchesGeneratedData(readmeBlock, 'README.md', runId, parsed.overallScore);

  const mdxPath = 'apps/website/content/docs/getting-started/benchmarking.mdx';
  const mdxBlock = extractMarkedBlock(
    readFileSync(join(REPO_ROOT, mdxPath), 'utf8'),
    '{/* SYNC:BENCHMARK:START */}',
    '{/* SYNC:BENCHMARK:END */}',
    mdxPath,
  );
  assertBlockMatchesGeneratedData(mdxBlock, mdxPath, runId, parsed.overallScore);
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
  const loaded = loadBenchScoreboard(argv);
  if (!loaded) {
    try {
      verifyCommittedTargetsCleanCheckout();
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
    console.log('Docs sync check passed (clean checkout: no local benchmark results; committed targets & markers verified).');
    return;
  }
  const { benchDir, scoreboard } = loaded;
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

  const cfg = results.configuration ?? {};
  const likeForLikeMeta = scoreboard.overall?.likeForLike ?? {};
  const likeScenarioCount = likeForLikeMeta.scenarioCount ?? Object.keys(scoreboard.rankings ?? {}).length;
  const headlineConns = conns.filter((c) => c > 1);
  const likeConnCount = likeForLikeMeta.connectionCount ?? (headlineConns.length || conns.length);
  const fwCount = scoreboard.frameworks?.length ?? 0;

  const deriveRunNote = () => {
    const ct = results.competitorTimeouts ?? scoreboard.competitorTimeouts;
    if (ct?.total > 0) {
      const list = (ct.frameworks ?? []).join(', ');
      return `Target and baseline servers recorded 0 socket timeouts; non-target comparison server(s) recorded ${ct.total} socket timeout(s) (${list}).`;
    }
    if (results.publishableReason) return String(results.publishableReason);
    return 'All measured frameworks recorded 0 socket timeouts.';
  };

  const generatedData = {
    runMeta: {
      runId: scoreboard.runId,
      timestamp: scoreboard.timestamp,
      tool: sys.toolVersion ?? scoreboard.tool ?? 'wrk 4.2.0',
      node: sys.nodeVersion ?? 'v26.15.1',
      bun: sys.bunVersion ?? 'v1.5.0',
      cpu: `${sys.cpuModel ?? 'Intel Xeon'} · ${sys.cpuCores ?? 16} logical cores`,
      profile: `${scoreboard.profile} · ${cfg.runs ?? 5} runs · ${cfg.duration ?? '15s'} · ${sys.cpuPinning ?? 'pinned'}`,
      timedCells: `${fwCount * Object.keys(scoreboard.rankings ?? {}).length * conns.length * (cfg.runs ?? 5)} × ${cfg.duration ?? '15s'}`,
      connections: conns.join(' · '),
      frameworksCount: String(fwCount),
      scenariosCount: String(Object.keys(scoreboard.rankings ?? {}).length),
      publishable: Boolean(scoreboard.publishable),
      note: deriveRunNote(),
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
    'realistic-api': 'Realistic API',
    'header-heavy': 'Header Heavy',
    'middleware-stack': 'Middleware Stack †',
    'error-handling': 'Error Handling †',
    'large-json': 'Large JSON',
    'static-file': 'Static File †',
    'high-params': 'High Params (8)',
    'unicode-emoji': 'Unicode & Emoji Route',
  };

  const activeFwIds = (scoreboard.frameworks ?? []).map((f: any) => f.id);
  const fwCols = activeFwIds.length > 0 ? activeFwIds : ['raw-node', 'nextrush-v4', 'fastify', 'hono', 'express'];
  const fwLabel = (id: string) => META_BY_FW[id]?.short ?? id;
  const rpsPrimary = generatedData.rps512;

  const isBunOnly = activeFwIds.length > 0 && activeFwIds.every((id: string) => id.endsWith('-bun') || id.includes('-bun-'));
  const baselineLabel = isBunOnly ? 'Raw Bun' : 'Raw Node.js';
  const warmupSummary = `${cfg.warmupDuration ?? '5s'} framework + ${cfg.scenarioWarmupDuration ?? '2s'} per-scenario`;
  const topologyLabel = cfg.topology === 'two-machine' ? 'Separate load-generator VM (VPC two-machine)' : 'Same host';
  const isolationSummary = `${topologyLabel} · taskset pinned (server ${cfg.pinCores ?? sys.cpuPinning ?? 'pinned'}, ${cfg.threads ?? 6} ${scoreboard.tool ?? 'wrk'} threads on ${cfg.clientPinCores ?? 'disjoint cores'})`;
  const loadModelSummary = `${cfg.loadModel?.kind ?? 'closed-loop'} (coordinated omission ${cfg.loadModel?.coordinatedOmissionCorrected ? 'corrected' : 'not corrected'}) · GC tracing ${cfg.traceGc ? 'on' : 'off'}`;
  const frameworksSummary = (scoreboard.frameworks ?? [])
    .map((fw: any) => (versions[fw.id] ? `${fw.name} (\`${versions[fw.id]}\`)` : fw.name))
    .join(' · ');

  const parseMs = (s: string) => {
    const n = Number.parseFloat(s);
    return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
  };

  const readmeBlock = `### Headline scoreboard

${likeScenarioCount} like-for-like scenarios × ${likeConnCount} concurrency levels × ${fwCount} frameworks. Geometric mean throughput ratio vs ${baselineLabel} baseline (1.000) with 95% bootstrap CI.

| Rank | Framework | Version | Ratio (vs ${isBunOnly ? 'Raw Bun' : 'Raw Node'}) | 95% CI |
| ---- | --------- | ------- | ------------------- | ------ |
${generatedData.overallScore
  .map((row: any) => {
    const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : String(row.rank);
    const isHighlight = row.id === 'nextrush-v4' || row.id === 'nextrush-bun' || row.id === 'raw-node' || row.id === 'raw-bun';
    const name = isHighlight ? `**${row.name}**` : row.name;
    return `| ${medal} | ${name} | \`${versions[row.id] ?? 'n/a'}\` | **${row.ratio.toFixed(3)}** | ${row.lo.toFixed(3)}-${row.hi.toFixed(3)} |`;
  })
  .join('\n')}

### Throughput @ ${primaryConn} connections (req/s)

Mean of ${cfg.runs ?? 5} runs · **${scoreboard.tool ?? 'wrk'}** · ${cfg.warmupDuration ?? '5s'}+${cfg.scenarioWarmupDuration ?? '2s'} warm-up · CPU-pinned (server \`${cfg.pinCores ?? sys.cpuPinning ?? 'pinned'}\`, client \`${cfg.clientPinCores ?? 'disjoint'}\`). **Bold** = fastest framework in row.

| Scenario | ${fwCols.map(fwLabel).join(' | ')} |
| -------- | ${fwCols.map(() => '--------').join(' | ')} |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.rps]));
    const bestFw = Math.max(...fwCols.filter((c: string) => c !== 'raw-node' && c !== 'raw-bun').map((c: string) => map[c] ?? 0));
    const cell = (c: string) => {
      const val = fmtInt(map[c] ?? 0);
      return c !== 'raw-node' && c !== 'raw-bun' && (map[c] ?? 0) === bestFw ? `**${val}**` : c === 'raw-node' || c === 'raw-bun' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

### p99 Latency @ ${primaryConn} connections (ms)

Median of ${cfg.runs ?? 5} runs' p99 (closed-loop \`${scoreboard.tool ?? 'wrk'}\`; lower is better). **Bold** = lowest framework p99 in row.

| Scenario | ${fwCols.map(fwLabel).join(' | ')} |
| -------- | ${fwCols.map(() => '--------').join(' | ')} |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.p99]));
    const bestFw = Math.min(...fwCols.filter((c: string) => c !== 'raw-node' && c !== 'raw-bun').map((c: string) => parseMs(map[c] ?? 'n/a')));
    const cell = (c: string) => {
      const val = map[c] ?? 'n/a';
      return c !== 'raw-node' && c !== 'raw-bun' && parseMs(val) === bestFw ? `**${val}**` : c === 'raw-node' || c === 'raw-bun' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

> **Full interactive dashboard** (heatmap, scenario explorer, scaling charts, methodology):
> **[Benchmarks on the docs site](https://nextrush.dev/docs/getting-started/benchmarking)** ·
> [suite source](./apps/benchmark) · [suite README](./apps/benchmark/README.md)

<details>
<summary><strong>Measurement environment (${scoreboard.runId})</strong></summary>

<br>

| | |
| --- | --- |
| **Run ID** | \`${scoreboard.runId}\` |
| **Tool** | ${generatedData.runMeta.tool} (process-isolated load generator) |
| **Profile** | \`${scoreboard.profile}\` · ${cfg.duration ?? '15s'} · ${cfg.runs ?? 5} runs · connections ${conns.join(' · ')} · order ${cfg.positionControl ?? 'rotated'} |
| **Warm-up** | ${warmupSummary} |
| **Load & CPU Isolation** | ${isolationSummary} |
| **Load Model & GC** | ${loadModelSummary} |
| **Runtime** | ${isBunOnly ? `Bun ${generatedData.runMeta.bun}` : `Node ${generatedData.runMeta.node}`} |
| **CPU** | ${sys.cpuModel ?? 'Intel Xeon'} · ${sys.cpuCores ?? 16} logical cores |
| **Timed cells** | ${generatedData.runMeta.timedCells} |
| **Frameworks** | ${frameworksSummary} |
| **Note** | ${generatedData.runMeta.note} |

Absolute RPS is machine-specific. Use **relative rankings on identical hardware** — re-run the suite on your box before capacity planning.

</details>`;

  const mdxNote = String(generatedData.runMeta.note ?? '')
    .replaceAll(' — ', ', ')
    .replaceAll('—', ', ')
    .replaceAll('–', '-');
  const mdxCalloutAndTable = `<CheckListCard tone="info" pill="Latest Benchmark Run (${scoreboard.runId} · ${topologyLabel})">
  <CheckItem tone="info">Measured on \`${sys.cpuModel ?? 'Intel Xeon'}\` (${sys.cpuCores ?? 16} logical cores, ${isBunOnly ? `Bun ${generatedData.runMeta.bun}` : `Node ${generatedData.runMeta.node}`}, \`${generatedData.runMeta.tool}\`, ${warmupSummary}, ${isolationSummary}, ${loadModelSummary}). Scoring reports geometric-mean throughput ratio vs ${baselineLabel} baseline (\`1.000\`) with 95% bootstrap confidence intervals. ${mdxNote}</CheckItem>
</CheckListCard>

<BenchmarkDashboard />

## How to read the scoreboard

The headline number is the **geometric mean throughput ratio** relative to the ${baselineLabel} baseline (\`1.000\`) over ${likeScenarioCount} like-for-like scenarios across ${(headlineConns.length ? headlineConns : conns).join(', ')} connections:

| Rank | Framework | Version | Ratio (vs ${isBunOnly ? 'Raw Bun' : 'Raw Node'}) | 95% CI | Role |
| ---- | --------- | ------- | ------------------- | ------ | ---- |
${generatedData.overallScore
  .map((row: any) => {
    const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : String(row.rank);
    const role = META_BY_FW[row.id]?.role ?? 'comparison';
    return `| ${medal} | **${row.name}** | \`${versions[row.id] ?? 'n/a'}\` | **${row.ratio.toFixed(3)}** | ${row.lo.toFixed(3)}-${row.hi.toFixed(3)} | ${role} |`;
  })
  .join('\n')}

## Summary table @ ${primaryConn} connections

Requests per second (mean of ${cfg.runs ?? 5} runs). **Bold** = fastest framework in row. \`†\` = idiomatic (not in headline score).

| Scenario | ${fwCols.map(fwLabel).join(' | ')} |
| -------- | ${fwCols.map(() => '--------').join(' | ')} |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.rps]));
    const bestFw = Math.max(...fwCols.filter((c: string) => c !== 'raw-node' && c !== 'raw-bun').map((c: string) => map[c] ?? 0));
    const cell = (c: string) => {
      const val = fmtInt(map[c] ?? 0);
      return c !== 'raw-node' && c !== 'raw-bun' && (map[c] ?? 0) === bestFw ? `**${val}**` : c === 'raw-node' || c === 'raw-bun' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

## p99 Latency @ ${primaryConn} connections (ms)

Median of ${cfg.runs ?? 5} runs' p99 (closed-loop \`${scoreboard.tool ?? 'wrk'}\`; lower is better). **Bold** = lowest framework p99 in row.

| Scenario | ${fwCols.map(fwLabel).join(' | ')} |
| -------- | ${fwCols.map(() => '--------').join(' | ')} |
${Object.entries(scenarioLabels)
  .filter(([id]) => rpsPrimary[id])
  .map(([id, label]) => {
    const map = Object.fromEntries((rpsPrimary[id] ?? []).map((r) => [r.id, r.p99]));
    const bestFw = Math.min(...fwCols.filter((c: string) => c !== 'raw-node' && c !== 'raw-bun').map((c: string) => parseMs(map[c] ?? 'n/a')));
    const cell = (c: string) => {
      const val = map[c] ?? 'n/a';
      return c !== 'raw-node' && c !== 'raw-bun' && parseMs(val) === bestFw ? `**${val}**` : c === 'raw-node' || c === 'raw-bun' ? `**${val}**` : val;
    };
    return `| ${label} | ${fwCols.map(cell).join(' | ')} |`;
  })
  .join('\n')}

## Measurement environment

| Property | Value |
| -------- | ----- |
| Run ID | \`${scoreboard.runId}\` |
| CPU | ${sys.cpuModel ?? 'Intel Xeon'} (${sys.cpuCores ?? 16} logical cores) |
| Runtime | ${isBunOnly ? `Bun ${generatedData.runMeta.bun}` : `Node.js ${generatedData.runMeta.node}`} |
| Load tool | ${generatedData.runMeta.tool} (process-isolated) |
| Profile | \`${scoreboard.profile}\` · ${cfg.duration ?? '15s'} per cell |
| Connections | ${conns.join(' · ')} |
| Runs / config | ${cfg.runs ?? 5} (mean ± sample stddev + CV%) |
| Warm-up | ${warmupSummary} |
| Isolation | ${isolationSummary} |
| Order | ${cfg.positionControl ?? 'rotated'} |
| Timed cells | ${generatedData.runMeta.timedCells} |

### Framework versions (recorded at run time)

| Server | Version | Role |
| ------ | ------- | ---- |
${generatedData.overallScore
  .map((row: any) => {
    const role = META_BY_FW[row.id]?.role ?? 'comparison';
    return `| ${row.name} | ${versions[row.id] ?? 'n/a'} | ${role} |`;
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
    let prev = '';
    try {
      prev = readFileSync(t.path, 'utf8');
    } catch {
      prev = '';
    }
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
