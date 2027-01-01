#!/usr/bin/env bun
/// <reference types="node" />
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE_ROOT = join(REPO_ROOT, 'apps/benchmark/archives/v5-2026-12-31');
const OUT_PATH = join(REPO_ROOT, 'apps/website/src/data/benchmark-v5.generated.json');

type RuntimeId = 'bun' | 'node';
type SuiteKey = 'bun-fn' | 'bun-class' | 'node-fn' | 'node-class' | 'bun-stress' | 'node-stress';

interface SuiteSpec {
  readonly key: SuiteKey;
  readonly dir: string;
  readonly label: string;
  readonly runtime: RuntimeId;
  readonly mode: 'release' | 'stress';
  readonly track: 'fn' | 'cls' | 'both';
  readonly durationSec: number;
  readonly runsPerCell: number;
  readonly order: 'rotated' | 'fixed';
}

const SUITE_SPECS: readonly SuiteSpec[] = [
  {
    key: 'bun-fn',
    dir: 'nextrush-suite/03-bun-fn',
    label: 'Bun Functional (Release)',
    runtime: 'bun',
    mode: 'release',
    track: 'fn',
    durationSec: 30,
    runsPerCell: 8,
    order: 'rotated',
  },
  {
    key: 'bun-class',
    dir: 'nextrush-suite/04-bun-class',
    label: 'Bun Class / DI (Release)',
    runtime: 'bun',
    mode: 'release',
    track: 'cls',
    durationSec: 30,
    runsPerCell: 8,
    order: 'rotated',
  },
  {
    key: 'node-fn',
    dir: 'nextrush-suite/01-node-fn',
    label: 'Node Functional (Release)',
    runtime: 'node',
    mode: 'release',
    track: 'fn',
    durationSec: 30,
    runsPerCell: 8,
    order: 'rotated',
  },
  {
    key: 'node-class',
    dir: 'nextrush-suite/02-node-class',
    label: 'Node Class / DI (Release)',
    runtime: 'node',
    mode: 'release',
    track: 'cls',
    durationSec: 30,
    runsPerCell: 8,
    order: 'rotated',
  },
  {
    key: 'bun-stress',
    dir: 'nextrush-suite/06-bun-stress',
    label: 'Bun Stress (256c / 512c / 1024c)',
    runtime: 'bun',
    mode: 'stress',
    track: 'both',
    durationSec: 20,
    runsPerCell: 3,
    order: 'fixed',
  },
  {
    key: 'node-stress',
    dir: 'nextrush-suite/05-node-stress',
    label: 'Node Stress (256c / 512c / 1024c)',
    runtime: 'node',
    mode: 'stress',
    track: 'both',
    durationSec: 20,
    runsPerCell: 3,
    order: 'fixed',
  },
];

const FRAMEWORK_META: Record<
  string,
  { short: string; role: 'baseline' | 'target' | 'comparison'; track?: 'fn' | 'cls' }
> = {
  'raw-bun': { short: 'Raw Bun', role: 'baseline' },
  'nextrush-bun': { short: 'NextRush', role: 'target', track: 'fn' },
  'nextrush-bun-class': { short: 'NextRush Class', role: 'target', track: 'cls' },
  'elysia-bun': { short: 'Elysia', role: 'comparison' },
  'hono-bun': { short: 'Hono', role: 'comparison' },
  'raw-node': { short: 'Raw Node', role: 'baseline' },
  'nextrush-node': { short: 'NextRush', role: 'target', track: 'fn' },
  'nextrush-node-class': { short: 'NextRush Class', role: 'target', track: 'cls' },
  fastify: { short: 'Fastify', role: 'comparison' },
  hono: { short: 'Hono', role: 'comparison' },
  'nestjs-node': { short: 'NestJS 12', role: 'comparison' },
};

const SCENARIO_META: Record<
  string,
  {
    name: string;
    method: string;
    path: string;
    category: string;
    fairness: 'like-for-like' | 'idiomatic';
    purpose: string;
    fairnessNote: string;
  }
> = {
  'hello-world': {
    name: 'Hello World',
    method: 'GET',
    path: '/',
    category: 'baseline',
    fairness: 'like-for-like',
    purpose: 'Minimal text response measuring pure framework dispatch overhead.',
    fairnessNote: 'Byte-identical response verified across all servers before timing.',
  },
  'json-serialize': {
    name: 'JSON Serialize',
    method: 'GET',
    path: '/json',
    category: 'serialization',
    fairness: 'like-for-like',
    purpose: 'Small JSON object response exercising everyday API serialization.',
    fairnessNote: 'Fastify runs without schema compilation so all servers use standard JSON.stringify.',
  },
  'route-params': {
    name: 'Route Params',
    method: 'GET',
    path: '/users/12345',
    category: 'routing',
    fairness: 'like-for-like',
    purpose: 'Dynamic path segment matching and parameter extraction.',
    fairnessNote: 'Identical single-parameter extraction across all routers.',
  },
  'query-string': {
    name: 'Query String',
    method: 'GET',
    path: '/search?q=benchmark&limit=10',
    category: 'parsing',
    fairness: 'like-for-like',
    purpose: 'Parse and return multiple query parameters from the URL.',
    fairnessNote: 'NextRush enforces parameter-count/length caps and prototype-key rejection by default.',
  },
  'post-json': {
    name: 'POST JSON',
    method: 'POST',
    path: '/users',
    category: 'parsing',
    fairness: 'like-for-like',
    purpose: 'Read a bounded JSON request body, parse it, and serialize a response.',
    fairnessNote: 'Fastify runs secure-json-parse; NextRush checks nesting depth and 1 MB body limit.',
  },
  'realistic-api': {
    name: 'Realistic API',
    method: 'GET',
    path: '/api/v1/tenants/acme/orders/42?include=items&currency=USD',
    category: 'realistic',
    fairness: 'like-for-like',
    purpose: 'Multi-segment tenant route combining route params, query parsing, and structured JSON.',
    fairnessNote: 'Combines routing, query parsing, and JSON serialization in one request.',
  },
  'high-params': {
    name: 'High Params (8)',
    method: 'GET',
    path: '/hp/a0/a1/a2/a3/a4/a5/a6/a7',
    category: 'routing',
    fairness: 'like-for-like',
    purpose: 'Deep parameterized route extracting eight dynamic segments in one match.',
    fairnessNote: 'Stresses segment trie traversal and parameter object allocation.',
  },
  'header-heavy': {
    name: 'Header Heavy',
    method: 'GET',
    path: '/headers',
    category: 'headers',
    fairness: 'like-for-like',
    purpose: 'Reads and echoes multiple request headers under high concurrency.',
    fairnessNote: 'Measures case-insensitive header lookup and response header serialization.',
  },
  'large-json': {
    name: 'Large JSON',
    method: 'GET',
    path: '/large-json',
    category: 'serialization',
    fairness: 'like-for-like',
    purpose: 'Serializes a multi-kilobyte JSON array payload under heavy concurrency.',
    fairnessNote: 'At 1024c on Node stress, all frameworks except raw-node recorded ~0.002-0.004% timeouts.',
  },
  'unicode-emoji': {
    name: 'Unicode & Emoji',
    method: 'GET',
    path: '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/user_%F0%9F%94%A5_99',
    category: 'routing',
    fairness: 'like-for-like',
    purpose: 'Percent-encoded UTF-8 and emoji route parameters decoded per request.',
    fairnessNote: 'Verifies safe UTF-8 decoding across Bengali script and 4-byte emoji segments.',
  },
  'middleware-stack': {
    name: 'Middleware Stack',
    method: 'GET',
    path: '/middleware',
    category: 'middleware',
    fairness: 'idiomatic',
    purpose: 'Runs 5 idiomatic middleware or hook layers, each setting one response header.',
    fairnessNote: 'Idiomatic mechanism per framework (excluded from headline score).',
  },
  'error-handling': {
    name: 'Error Handling',
    method: 'GET',
    path: '/error',
    category: 'error',
    fairness: 'idiomatic',
    purpose: 'Throws an error inside the handler and formats an HTTP 500 JSON response.',
    fairnessNote: 'Idiomatic error pipeline per framework (excluded from headline score; intentional 500s).',
  },
  'static-file': {
    name: 'Static File',
    method: 'GET',
    path: '/static/bench.txt',
    category: 'static',
    fairness: 'idiomatic',
    purpose: 'Serves a static fixture file via each framework static file mechanism.',
    fairnessNote: 'Idiomatic static serving per framework (excluded from headline score).',
  },
};

function parseMs(raw: string): number {
  const text = raw.trim();
  const match = /^([\d.]+)\s*(us|µs|ms|s)$/i.exec(text);
  if (!match) return 0;
  const val = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') return Number((val * 1000).toFixed(3));
  if (unit === 'us' || unit === 'µs') return Number((val / 1000).toFixed(4));
  return Number(val.toFixed(3));
}

function parseVersionsFromReport(reportMd: string): Record<string, string> {
  const versions: Record<string, string> = {};
  const section = reportMd.split('## Frameworks Under Test')[1]?.split('\n## ')[0] ?? '';
  for (const line of section.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cols = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length < 3 || cols[0] === 'Server' || cols[0].startsWith('---')) continue;
    versions[cols[0]] = cols[1];
  }
  return versions;
}

function parseCsv(csvRaw: string): Record<string, string>[] {
  const lines = csvRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    const row: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      row[headers[i]] = parts[i] ?? '';
    }
    return row;
  });
}

interface ScoreboardRow {
  fwId: string;
  name: string;
  ratio: number;
  lo: number;
  hi: number;
  wins: number;
  sharedLeads?: number;
  rank: number;
}

interface ScoreboardJson {
  runId: string;
  timestamp: string;
  profile: string;
  tool: string;
  connections: number[];
  primaryConnection: number;
  system?: { node?: string };
  frameworks: { id: string; name: string }[];
  overall?: { likeForLike?: { rows?: ScoreboardRow[] } };
  ratioPerConnection?: Record<string, { rows?: ScoreboardRow[] }>;
}

function loadNextRushSuite(spec: SuiteSpec) {
  const baseDir = join(ARCHIVE_ROOT, spec.dir);
  const scoreboard = JSON.parse(
    readFileSync(join(baseDir, 'scoreboard.json'), 'utf8'),
  ) as ScoreboardJson;
  const csvRows = parseCsv(readFileSync(join(baseDir, 'results.csv'), 'utf8'));
  const reportMd = readFileSync(join(baseDir, 'REPORT.md'), 'utf8');
  const versions = parseVersionsFromReport(reportMd);

  const frameworks = scoreboard.frameworks.map((fw) => {
    const meta = FRAMEWORK_META[fw.id] as
      | { short: string; role: 'baseline' | 'target' | 'comparison'; track?: 'fn' | 'cls' }
      | undefined;
    return {
      id: fw.id,
      name: fw.name,
      short: meta?.short ?? fw.name,
      version: versions[fw.id] ?? 'recorded',
      role: meta?.role ?? 'comparison',
      ...(meta?.track ? { track: meta.track } : {}),
    };
  });

  const mapOverallRow = (row: ScoreboardRow) => {
    const meta = FRAMEWORK_META[row.fwId] as { short: string } | undefined;
    return {
      id: row.fwId,
      name: row.name,
      short: meta?.short ?? row.name,
      ratio: Number(row.ratio.toFixed(4)),
      lo: Number(row.lo.toFixed(4)),
      hi: Number(row.hi.toFixed(4)),
      wins: row.wins,
      sharedLeads: row.sharedLeads ?? 0,
      rank: row.rank,
    };
  };

  const overall = (scoreboard.overall?.likeForLike?.rows ?? []).map(mapOverallRow);

  const overallByConnection: Record<string, ReturnType<typeof mapOverallRow>[]> = {};
  for (const [conn, entry] of Object.entries(scoreboard.ratioPerConnection ?? {})) {
    if (Array.isArray(entry.rows) && entry.rows.length > 0) {
      overallByConnection[conn] = entry.rows.map(mapOverallRow);
    }
  }

  const scenarioOrder: string[] = [];
  const cells: Record<
    string,
    Record<
      string,
      {
        id: string;
        rps: number;
        stddev: number;
        cv: number;
        p50Ms: number;
        p99Ms: number;
        p50: string;
        p99: string;
        ratio: number;
        ratioLo: number;
        ratioHi: number;
        rank: number;
        tiedWithNext: boolean;
        non2xx: number;
      }[]
    >
  > = {};

  for (const row of csvRows) {
    const scId = row.scenario_id;
    const conn = row.connections;
    if (!scId || !conn) continue;
    if (!scenarioOrder.includes(scId)) scenarioOrder.push(scId);
    cells[scId] ??= {};
    cells[scId][conn] ??= [];
    cells[scId][conn].push({
      id: row.framework_id,
      rps: Math.round(Number(row.rps_mean)),
      stddev: Math.round(Number(row.rps_stddev)),
      cv: Number(Number(row.cv_pct).toFixed(2)),
      p50Ms: parseMs(row.latency_p50),
      p99Ms: parseMs(row.latency_p99),
      p50: row.latency_p50,
      p99: row.latency_p99,
      ratio: Number(Number(row.ratio_to_baseline).toFixed(4)),
      ratioLo: Number(Number(row.ratio_lo).toFixed(4)),
      ratioHi: Number(Number(row.ratio_hi).toFixed(4)),
      rank: Number(row.rank),
      tiedWithNext: row.tied_with_next === 'true',
      non2xx: Number(row.non_2xx || 0),
    });
  }

  for (const scId of Object.keys(cells)) {
    for (const conn of Object.keys(cells[scId])) {
      cells[scId][conn].sort((a, b) => b.rps - a.rps);
    }
  }

  const scenarios = scenarioOrder.map((id) => {
    const meta = SCENARIO_META[id] as
      | {
          name: string;
          method: string;
          path: string;
          category: string;
          fairness: 'like-for-like' | 'idiomatic';
          purpose: string;
          fairnessNote: string;
        }
      | undefined;
    return {
      id,
      name: meta?.name ?? id,
      method: meta?.method ?? 'GET',
      path: meta?.path ?? '/',
      category: meta?.category ?? 'general',
      fairness: meta?.fairness ?? 'like-for-like',
      purpose: meta?.purpose ?? '',
      fairnessNote: meta?.fairnessNote ?? '',
    };
  });

  return {
    id: spec.key,
    label: spec.label,
    runtime: spec.runtime,
    mode: spec.mode,
    track: spec.track,
    runId: scoreboard.runId,
    timestamp: scoreboard.timestamp,
    profile: scoreboard.profile,
    tool: scoreboard.tool,
    durationSec: spec.durationSec,
    runsPerCell: spec.runsPerCell,
    order: spec.order,
    connections: scoreboard.connections,
    primaryConnection: scoreboard.primaryConnection,
    hardware: 'AWS EC2 c8i.2xlarge (Intel Xeon 6975P-C, 8 vCPU, dedicated two-machine)',
    nodeVersion: scoreboard.system?.node ?? 'v26.15.1',
    nextrushVersion: '5.0.0-beta.3',
    frameworks,
    overall,
    overallByConnection,
    scenarios,
    cells,
  };
}

const FASTIFY_TIER: Record<string, 'baseline' | 'minimal' | 'full' | 'specialized'> = {
  'node-http': 'baseline',
  connect: 'minimal',
  polka: 'minimal',
  '0http': 'minimal',
  restana: 'minimal',
  srvx: 'minimal',
  micro: 'minimal',
  'connect-router': 'minimal',
  'whatwg-node-server': 'minimal',
  microrouter: 'minimal',
  'nextrush-class': 'full',
  nextrush: 'full',
  fastify: 'full',
  h3: 'full',
  hono: 'full',
  elysia: 'full',
  adonisjs: 'full',
  koa: 'full',
  restify: 'full',
  'koa-router': 'full',
  express: 'full',
  hapi: 'full',
  'express-with-middlewares': 'specialized',
  'fastify-big-json': 'specialized',
  'trpc-router': 'specialized',
};

function loadFastifySuite() {
  const md = readFileSync(
    join(ARCHIVE_ROOT, 'community-suites/fastify-benchmarks/SUMMARY.md'),
    'utf8',
  );
  const parseBlock = (heading: string) => {
    const start = md.indexOf(heading);
    if (start === -1) return [];
    const rest = md.slice(start + heading.length);
    const nextHeading = rest.indexOf('===');
    const chunk = nextHeading === -1 ? rest : rest.slice(0, nextHeading);
    const rows: {
      rank: number;
      id: string;
      rps: number;
      p99Ms: number;
      errs: number;
      tier: 'baseline' | 'minimal' | 'full' | 'specialized';
    }[] = [];
    for (const line of chunk.split('\n')) {
      const m = /^\s*(\d+)\.\s+([\w-]+)\s+([\d.]+)\s+req\/s\s+p99=([\d.]+)ms\s+errs=(\d+)/.exec(
        line,
      );
      if (!m) continue;
      const id = m[2];
      rows.push({
        rank: Number(m[1]),
        id,
        rps: Number(Number(m[3]).toFixed(1)),
        p99Ms: Number(m[4]),
        errs: Number(m[5]),
        tier: FASTIFY_TIER[id] ?? 'full',
      });
    }
    return rows;
  };

  return {
    meta: {
      machine: 'AWS EC2 c8i.2xlarge (us-east-1, single-machine)',
      tool: 'autocannon -c 100 -p 10 -d 40',
      connections: 100,
      pipelining: 10,
      durationSec: 40,
      nextrushVersion: '5.0.0-beta.3',
    },
    get: parseBlock('=== GET SUMMARY (ranked by req/s) ==='),
    post: parseBlock('=== POST SUMMARY (ranked by req/s) ==='),
  };
}

function parseBundleKb(raw: string): number | null {
  const text = raw.trim();
  if (!text || text.toLowerCase() === 'n/a') return null;
  const m = /^([\d.]+)\s*(KB|MB|B)$/i.exec(text);
  if (!m) return null;
  const val = Number(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === 'MB') return Number((val * 1024).toFixed(1));
  if (unit === 'B') return Number((val / 1024).toFixed(2));
  return Number(val.toFixed(1));
}

function loadSaltyAomSuite() {
  const md = readFileSync(
    join(ARCHIVE_ROOT, 'community-suites/saltyaom-bun-http/results.md'),
    'utf8',
  );
  const rows: {
    rank: number;
    id: string;
    runtime: 'bun' | 'node' | 'deno';
    geomean: number;
    ping: number;
    query: number;
    body: number;
    video: number;
    bundleKb: number | null;
    startupMs: number;
    memBeforeMb: number;
    memAfterMb: number;
    usesStaticRoutes: boolean;
  }[] = [];

  const num = (s: string) => Number(s.replace(/,/g, '').trim());
  let rank = 0;

  for (const line of md.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cols = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length < 10 || cols[0] === 'Framework' || cols[0].startsWith('---')) continue;
    rank++;
    const id = cols[0];
    const runtime = cols[1] as 'bun' | 'node' | 'deno';
    const memMatch = /([\d.]+)\s*\/\s*([\d.]+)\s*MB/i.exec(cols[9]);
    rows.push({
      rank,
      id,
      runtime,
      geomean: Number(num(cols[2]).toFixed(1)),
      ping: Number(num(cols[3]).toFixed(1)),
      query: Number(num(cols[4]).toFixed(1)),
      body: Number(num(cols[5]).toFixed(1)),
      video: Number(num(cols[6]).toFixed(1)),
      bundleKb: parseBundleKb(cols[7]),
      startupMs: Number(cols[8].replace(/ms/i, '').trim()),
      memBeforeMb: memMatch ? Number(memMatch[1]) : 0,
      memAfterMb: memMatch ? Number(memMatch[2]) : 0,
      usesStaticRoutes: runtime === 'bun' && (id === 'bun' || id === 'elysia' || id === 'elysia-aot'),
    });
  }

  return {
    meta: {
      machine: 'AWS EC2 c8i.2xlarge (us-east-1, single-machine)',
      tool: 'bombardier v1.2.6 (Mode 1 Full, RPS unlimited, 3 trials/endpoint)',
      nextrushVersion: '5.0.0-beta.3',
      totalTargets: rows.length,
    },
    rows,
  };
}

function buildDataset() {
  const suites: Record<string, ReturnType<typeof loadNextRushSuite>> = {};
  for (const spec of SUITE_SPECS) {
    suites[spec.key] = loadNextRushSuite(spec);
  }

  return {
    schemaVersion: 2,
    archiveDir: 'apps/benchmark/archives/v5-2026-12-31',
    rawBundle: {
      filename: 'nextrush-v5-all-benchmarks-2026-12-31.tar.gz',
      sizeMb: 30.23,
      sha256: '2e6082e5c8f62fb0bcbd25f9610def24de6cb03ad63ddfc10b2045fa9a21b0d9',
    },
    nextrushSuites: suites,
    fastifySuite: loadFastifySuite(),
    saltyaomSuite: loadSaltyAomSuite(),
  };
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const dataset = buildDataset();
  const serialized = `${JSON.stringify(dataset, null, 2)}\n`;

  if (checkOnly) {
    let existing = '';
    try {
      existing = readFileSync(OUT_PATH, 'utf8');
    } catch {
      console.error(`Missing generated benchmark dataset at ${OUT_PATH}`);
      process.exit(1);
    }
    if (existing !== serialized) {
      console.error(
        `Stale benchmark dataset at ${OUT_PATH}. Run: bun scripts/generate-benchmark-v5-data.ts`,
      );
      process.exit(1);
    }
    console.log('v5 benchmark dataset check passed.');
    return;
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, serialized, 'utf8');
  console.log(
    `Generated ${OUT_PATH} (${String(Object.keys(dataset.nextrushSuites).length)} NextRush suites, ` +
      `${String(dataset.fastifySuite.get.length)} Fastify GET / ${String(dataset.fastifySuite.post.length)} POST, ` +
      `${String(dataset.saltyaomSuite.rows.length)} SaltyAom targets).`,
  );
}

main();
