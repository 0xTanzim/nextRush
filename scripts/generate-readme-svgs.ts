#!/usr/bin/env bun
/// <reference types="node" />
/* oxlint-disable typescript/restrict-template-expressions -- SVG markup builder interpolates numeric coordinates and dimensions */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = join(REPO_ROOT, 'apps/website/src/data/benchmark-v5.generated.json');
const OUT_DIR = join(REPO_ROOT, 'docs/assets');

interface FrameworkMeta {
  id: string;
  name: string;
  short: string;
  version: string;
  role: string;
}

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
  runsPerCell: number;
  durationSec: number;
  connections: number[];
  frameworks: FrameworkMeta[];
  overall: OverallRow[];
}

interface FastifyRow {
  id: string;
  rps: number;
  p99Ms: number;
  tier: string;
}

interface SaltyRow {
  id: string;
  runtime: string;
  geomean: number;
  ping: number;
  memAfterMb: number;
  startupMs: number;
}

interface V5Dataset {
  nextrushSuites: Record<string, SuiteData>;
  fastifySuite: { get: FastifyRow[]; post: FastifyRow[] };
  saltyaomSuite: { rows: SaltyRow[] };
}

interface Theme {
  bg: string;
  panel: string;
  border: string;
  track: string;
  fg: string;
  fgMuted: string;
  fgSubtle: string;
  fn: string;
  fnText: string;
  cls: string;
  clsText: string;
  bun: string;
  ok: string;
  okText: string;
  warn: string;
  info: string;
  err: string;
  raw: string;
}

const DARK: Theme = {
  bg: '#0d1117',
  panel: '#141922',
  border: '#262f3d',
  track: '#1d2532',
  fg: '#f0f4f8',
  fgMuted: '#a2adb9',
  fgSubtle: '#738091',
  fn: '#f16913',
  fnText: '#ff964d',
  cls: '#8b5cf6',
  clsText: '#c4b5fd',
  bun: '#10b981',
  ok: '#22c55e',
  okText: '#4ade80',
  warn: '#eab308',
  info: '#38bdf8',
  err: '#ef4444',
  raw: '#64748b',
};

const LIGHT: Theme = {
  bg: '#ffffff',
  panel: '#f8fafc',
  border: '#e2e8f0',
  track: '#e8edf3',
  fg: '#0f172a',
  fgMuted: '#475569',
  fgSubtle: '#64748b',
  fn: '#ea580c',
  fnText: '#c2410c',
  cls: '#7c3aed',
  clsText: '#6d28d9',
  bun: '#059669',
  ok: '#16a34a',
  okText: '#15803d',
  warn: '#ca8a04',
  info: '#0284c7',
  err: '#dc2626',
  raw: '#94a3b8',
};

const SANS = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanVersion(suite: SuiteData, id: string, fallback: string): string {
  const v = suite.frameworks.find((f) => f.id === id)?.version;
  if (!v || v === 'not recorded') return fallback;
  return v
    .replace(' (workspace)', '')
    .replace(/^@nestjs\/core@/, '')
    .replace(/^hono@/, '')
    .split(' + ')[0];
}

function colorFor(id: string, t: Theme): { bar: string; text: string; highlight: boolean } {
  if (id === 'nextrush-bun' || id === 'nextrush-node' || id === 'nextrush') {
    return { bar: t.fn, text: t.fnText, highlight: true };
  }
  if (id === 'nextrush-bun-class' || id === 'nextrush-node-class' || id === 'nextrush-class') {
    return { bar: t.cls, text: t.clsText, highlight: true };
  }
  if (id === 'fastify') return { bar: t.bun, text: t.fgMuted, highlight: false };
  if (id === 'elysia-bun' || id === 'elysia') return { bar: t.warn, text: t.fgMuted, highlight: false };
  if (id === 'hono-bun' || id === 'hono') return { bar: t.info, text: t.fgMuted, highlight: false };
  if (id === 'nestjs-node' || id === 'nest') return { bar: t.err, text: t.fgMuted, highlight: false };
  return { bar: t.raw, text: t.fgSubtle, highlight: false };
}

interface BarEntry {
  id: string;
  label: string;
  value: number;
  valueText: string;
}

function renderPanel(
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  accent: string,
  entries: BarEntry[],
  maxVal: number,
  t: Theme,
  noteText?: string,
  noteColor?: string,
): string {
  const padX = 18;
  const labelW = 148;
  const valW = 70;
  const barX = padX + labelW;
  const barW = w - padX * 2 - labelW - valW - 10;
  const startY = 58;
  const stepY = entries.length >= 6 ? 27 : 31;

  const rows = entries
    .map((e, i) => {
      const ry = startY + i * stepY;
      const c = colorFor(e.id, t);
      const fillW = Math.max(4, Math.round((e.value / maxVal) * barW));
      return [
        `<text x="${padX}" y="${ry + 12}" font-family="${SANS}" font-size="11.5" font-weight="${c.highlight ? '700' : '500'}" fill="${c.highlight ? c.text : t.fg}">${esc(e.label)}</text>`,
        `<rect x="${barX}" y="${ry + 2}" width="${barW}" height="12" rx="4" fill="${t.track}"/>`,
        `<rect x="${barX}" y="${ry + 2}" width="${fillW}" height="12" rx="4" fill="${c.bar}" fill-opacity="${c.highlight ? '0.96' : '0.72'}"/>`,
        `<text x="${w - padX}" y="${ry + 12}" text-anchor="end" font-family="${MONO}" font-size="11.5" font-weight="${c.highlight ? '700' : '500'}" fill="${c.highlight ? c.text : t.fgMuted}">${esc(e.valueText)}</text>`,
      ].join('');
    })
    .join('');

  return [
    `<g transform="translate(${x}, ${y})">`,
    `<rect x="0" y="0" width="${w}" height="${h}" rx="12" fill="${t.panel}" stroke="${t.border}" stroke-width="1"/>`,
    `<rect x="0" y="0" width="${w}" height="3" rx="1.5" fill="${accent}"/>`,
    `<text x="${padX}" y="26" font-family="${SANS}" font-size="13.5" font-weight="700" fill="${t.fg}">${esc(title)}</text>`,
    `<text x="${padX}" y="42" font-family="${MONO}" font-size="10.5" fill="${t.fgSubtle}">${esc(subtitle)}</text>`,
    noteText
      ? `<text x="${w - padX}" y="26" text-anchor="end" font-family="${MONO}" font-size="10" font-weight="700" fill="${noteColor ?? t.fgMuted}">${esc(noteText)}</text>`
      : '',
    rows,
    `</g>`,
  ].join('');
}

export function buildMainSvg(data: V5Dataset, t: Theme): string {
  const s = data.nextrushSuites;
  const rowOf = (k: string, id: string) => s[k].overall.find((r) => r.id === id);
  const ratio = (k: string, id: string) => rowOf(k, id)?.ratio ?? 0;

  const elysiaVer = cleanVersion(s['bun-fn'], 'elysia-bun', '2.0.0-rc.10');
  const honoVer = cleanVersion(s['bun-fn'], 'hono-bun', '5.0.3');
  const fastifyVer = cleanVersion(s['node-fn'], 'fastify', '5.12.10');
  const nestVer = cleanVersion(s['node-class'], 'nestjs-node', '12.7.3');

  const bunStressFn = rowOf('bun-stress', 'nextrush-bun')!;
  const bunStressCls = rowOf('bun-stress', 'nextrush-bun-class')!;
  const bunDiCost = ((bunStressFn.ratio - bunStressCls.ratio) / bunStressFn.ratio) * 100;

  const nodeStressFn = rowOf('node-stress', 'nextrush-node')!;
  const nodeStressCls = rowOf('node-stress', 'nextrush-node-class')!;
  const nodeDiCost = ((nodeStressFn.ratio - nodeStressCls.ratio) / nodeStressFn.ratio) * 100;

  const nodeNestRatio = ratio('node-class', 'nestjs-node');
  const nodeClsRatio = ratio('node-class', 'nextrush-node-class');
  const nestSpeedup = nodeNestRatio > 0 ? (nodeClsRatio / nodeNestRatio).toFixed(2) : 'n/a';

  const bunRel: BarEntry[] = [
    { id: 'elysia-bun', label: `Elysia ${elysiaVer}`, value: ratio('bun-fn', 'elysia-bun'), valueText: `${(ratio('bun-fn', 'elysia-bun') * 100).toFixed(1)}%` },
    { id: 'raw-bun', label: 'Raw Bun', value: 1, valueText: '100.0%' },
    { id: 'nextrush-bun', label: 'NextRush Fn', value: ratio('bun-fn', 'nextrush-bun'), valueText: `${(ratio('bun-fn', 'nextrush-bun') * 100).toFixed(1)}%` },
    { id: 'nextrush-bun-class', label: 'NextRush Class*', value: ratio('bun-class', 'nextrush-bun-class'), valueText: `${(ratio('bun-class', 'nextrush-bun-class') * 100).toFixed(1)}%` },
    { id: 'hono-bun', label: `Hono ${honoVer}`, value: ratio('bun-fn', 'hono-bun'), valueText: `${(ratio('bun-fn', 'hono-bun') * 100).toFixed(1)}%` },
  ];

  const bunStr: BarEntry[] = [
    { id: 'raw-bun', label: 'Raw Bun', value: 1, valueText: '100.0%' },
    { id: 'nextrush-bun', label: 'NextRush Fn', value: bunStressFn.ratio, valueText: `${(bunStressFn.ratio * 100).toFixed(1)}%` },
    { id: 'nextrush-bun-class', label: 'NextRush Class', value: bunStressCls.ratio, valueText: `${(bunStressCls.ratio * 100).toFixed(1)}%` },
    { id: 'elysia-bun', label: `Elysia ${elysiaVer}`, value: ratio('bun-stress', 'elysia-bun'), valueText: `${(ratio('bun-stress', 'elysia-bun') * 100).toFixed(1)}%` },
    { id: 'hono-bun', label: `Hono ${honoVer}`, value: ratio('bun-stress', 'hono-bun'), valueText: `${(ratio('bun-stress', 'hono-bun') * 100).toFixed(1)}%` },
  ];

  const nodeRel: BarEntry[] = [
    { id: 'raw-node', label: 'Raw Node v26', value: 1, valueText: '100.0%' },
    { id: 'fastify', label: `Fastify ${fastifyVer}`, value: ratio('node-fn', 'fastify'), valueText: `${(ratio('node-fn', 'fastify') * 100).toFixed(1)}%` },
    { id: 'nextrush-node', label: 'NextRush Fn', value: ratio('node-fn', 'nextrush-node'), valueText: `${(ratio('node-fn', 'nextrush-node') * 100).toFixed(1)}%` },
    { id: 'nextrush-node-class', label: 'NextRush Class*', value: nodeClsRatio, valueText: `${(nodeClsRatio * 100).toFixed(1)}%` },
    { id: 'hono', label: `Hono ${honoVer}`, value: ratio('node-fn', 'hono'), valueText: `${(ratio('node-fn', 'hono') * 100).toFixed(1)}%` },
    { id: 'nestjs-node', label: `NestJS ${nestVer}*`, value: nodeNestRatio, valueText: `${(nodeNestRatio * 100).toFixed(1)}%` },
  ];

  const nodeStr: BarEntry[] = [
    { id: 'raw-node', label: 'Raw Node v26', value: 1, valueText: '100.0%' },
    { id: 'fastify', label: `Fastify ${fastifyVer}`, value: ratio('node-stress', 'fastify'), valueText: `${(ratio('node-stress', 'fastify') * 100).toFixed(1)}%` },
    { id: 'nextrush-node', label: 'NextRush Fn', value: nodeStressFn.ratio, valueText: `${(nodeStressFn.ratio * 100).toFixed(1)}%` },
    { id: 'nextrush-node-class', label: 'NextRush Class', value: nodeStressCls.ratio, valueText: `${(nodeStressCls.ratio * 100).toFixed(1)}%` },
    { id: 'hono', label: `Hono ${honoVer}`, value: ratio('node-stress', 'hono'), valueText: `${(ratio('node-stress', 'hono') * 100).toFixed(1)}%` },
  ];

  const W = 980;
  const H = 562;
  const pad = 24;
  const gap = 18;
  const pw = (W - pad * 2 - gap) / 2;
  const ph = 218;

  const bunRelMeta = `${s['bun-fn'].runsPerCell}×${s['bun-fn'].durationSec}s · ${s['bun-fn'].connections.join('c, ')}c · 7 L4L`;
  const bunStrMeta = `${s['bun-stress'].runsPerCell}×${s['bun-stress'].durationSec}s · ${s['bun-stress'].connections.join('c, ')}c · 10 L4L`;
  const nodeRelMeta = `${s['node-fn'].runsPerCell}×${s['node-fn'].durationSec}s · ${s['node-fn'].connections.join('c, ')}c · 7 L4L`;
  const nodeStrMeta = `${s['node-stress'].runsPerCell}×${s['node-stress'].durationSec}s · ${s['node-stress'].connections.join('c, ')}c · 10 L4L`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="NextRush v5 two-machine benchmark summary">`,
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="16" fill="${t.bg}" stroke="${t.border}"/>`,
    `<text x="${pad}" y="30" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1.2" fill="${t.fnText}">NEXTRUSH v5 · TWO-MACHINE BENCHMARK SUITE</text>`,
    `<text x="${W - pad}" y="30" text-anchor="end" font-family="${MONO}" font-size="11" fill="${t.fgSubtle}">AWS c8i.2xlarge · oha 1.17.0</text>`,
    `<text x="${pad}" y="52" font-family="${SANS}" font-size="16" font-weight="700" fill="${t.fg}">Geometric Mean Throughput vs Bare Runtime Baseline (100%)</text>`,
    renderPanel(pad, 70, pw, ph, 'Bun Release', bunRelMeta, t.bun, bunRel, 1.02, t, `Elysia #1 · NR ${(ratio('bun-fn', 'nextrush-bun') * 100).toFixed(1)}%`, t.fgMuted),
    renderPanel(pad + pw + gap, 70, pw, ph, 'Bun Stress', bunStrMeta, t.ok, bunStr, 1.02, t, `#1 fw (${bunStressFn.wins} wins) · DI -${bunDiCost.toFixed(1)}%`, t.okText),
    renderPanel(pad, 70 + ph + gap, pw, ph + 8, 'Node.js Release', nodeRelMeta, t.fn, nodeRel, 1.02, t, `Fastify #1 · ${nestSpeedup}× Nest`, t.fgMuted),
    renderPanel(pad + pw + gap, 70 + ph + gap, pw, ph + 8, 'Node.js Stress', nodeStrMeta, t.cls, nodeStr, 1.02, t, `DI cost: ${nodeDiCost.toFixed(1)}%`, t.fgMuted),
    `<text x="${pad}" y="${H - 16}" font-family="${MONO}" font-size="10.5" fill="${t.fgSubtle}">* Class/DI &amp; NestJS ran in separate Release suites vs the same bare runtime (100.0%). Exact versions shown.</text>`,
    `<text x="${W - pad}" y="${H - 16}" text-anchor="end" font-family="${MONO}" font-size="10.5" font-weight="600" fill="${t.fgMuted}">nextrush.dev/docs/benchmarks</text>`,
    `</svg>`,
  ].join('');
}

export function buildCommunitySvg(data: V5Dataset, t: Theme): string {
  const fTop = data.fastifySuite.get
    .filter((r) => r.tier === 'full')
    .sort((a, b) => b.rps - a.rps)
    .slice(0, 5);
  const fMax = Math.max(...fTop.map((r) => r.rps), 1);

  const fEntries: BarEntry[] = fTop.map((r) => ({
    id: r.id,
    label: r.id,
    value: r.rps,
    valueText: `${(r.rps / 1000).toFixed(1)}k/s`,
  }));

  const nodeCount = data.saltyaomSuite.rows.filter((r) => r.runtime === 'node').length;
  const sIds = ['nextrush', 'fastify', 'hono', 'nextrush-class', 'nest', 'express'];
  const sRows = sIds
    .map((id) => data.saltyaomSuite.rows.find((r) => r.runtime === 'node' && r.id === id))
    .filter((r): r is SaltyRow => Boolean(r))
    .sort((a, b) => a.memAfterMb - b.memAfterMb);
  const sMax = Math.max(...sRows.map((r) => r.memAfterMb), 1);

  const sEntries: BarEntry[] = sRows.map((r) => ({
    id: r.id,
    label: r.id,
    value: r.memAfterMb,
    valueText: `${r.memAfterMb.toFixed(1)} MB`,
  }));

  const W = 980;
  const H = 326;
  const pad = 24;
  const gap = 18;
  const pw = (W - pad * 2 - gap) / 2;
  const ph = 228;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Independent community benchmark highlights">`,
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="16" fill="${t.bg}" stroke="${t.border}"/>`,
    `<text x="${pad}" y="30" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1.2" fill="${t.info}">INDEPENDENT COMMUNITY SUITES · SINGLE-MACHINE</text>`,
    `<text x="${W - pad}" y="30" text-anchor="end" font-family="${MONO}" font-size="11" fill="${t.fgSubtle}">AWS c8i.2xlarge · upstream verbatim</text>`,
    `<text x="${pad}" y="52" font-family="${SANS}" font-size="15.5" font-weight="700" fill="${t.fg}">Throughput Leadership &amp; Memory Footprint on Node.js</text>`,
    renderPanel(pad, 68, pw, ph, 'fastify/benchmarks · GET /', 'autocannon -c 100 -p 10 -d 40 · higher = better', t.cls, fEntries, fMax, t, '#1 & #2 Full', t.okText),
    renderPanel(pad + pw + gap, 68, pw, ph, 'SaltyAom · After-Load RSS', 'bombardier Mode 1 · lower = better', t.ok, sEntries, sMax, t, `Lowest of ${nodeCount} Node`, t.okText),
    `<text x="${pad}" y="${H - 12}" font-family="${MONO}" font-size="10.5" fill="${t.fgSubtle}">Single-machine loopback results are kept separate from two-machine oha ratios above.</text>`,
    `<text x="${W - pad}" y="${H - 12}" text-anchor="end" font-family="${MONO}" font-size="10.5" font-weight="600" fill="${t.fgMuted}">nextrush.dev/docs/benchmarks</text>`,
    `</svg>`,
  ].join('');
}

function buildHighlightsSvg(data: V5Dataset, t: Theme): string {
  const bunFn = data.nextrushSuites['bun-fn'].overall.find((r) => r.id === 'nextrush-bun');
  const bunStressFn = data.nextrushSuites['bun-stress'].overall.find((r) => r.id === 'nextrush-bun');
  const nodeClsNr = data.nextrushSuites['node-class'].overall.find((r) => r.id === 'nextrush-node-class');
  const nodeClsNest = data.nextrushSuites['node-class'].overall.find((r) => r.id === 'nestjs-node');
  const nodeSalty = data.saltyaomSuite.rows.filter((r) => r.runtime === 'node');
  const nodeLowest = nodeSalty.reduce((best, cur) => (cur.memAfterMb < best.memAfterMb ? cur : best));

  if (!bunFn || !bunStressFn || !nodeClsNr || !nodeClsNest) {
    throw new Error('Missing required rows for README highlights SVG.');
  }

  const bunStressRank =
    data.nextrushSuites['bun-stress'].overall.filter((r) => r.id !== 'raw-bun').indexOf(bunStressFn) + 1;
  const nestSpeedup = nodeClsNr.ratio / nodeClsNest.ratio;

  const cards = [
    {
      label: 'BUN RELEASE · 256c',
      value: `${(bunFn.ratio * 100).toFixed(1)}%`,
      sub: `${bunFn.ratio.toFixed(3)}× of raw Bun`,
      accent: t.fn,
      text: t.fnText,
    },
    {
      label: 'BUN STRESS · 1024c',
      value: `#${bunStressRank} fw`,
      sub: `${bunStressFn.ratio.toFixed(3)}× · ${bunStressFn.wins} wins`,
      accent: t.ok,
      text: t.okText,
    },
    {
      label: 'VS NESTJS 12 · NODE',
      value: `${nestSpeedup.toFixed(2)}×`,
      sub: 'zero reflect-metadata',
      accent: t.cls,
      text: t.clsText,
    },
    {
      label: 'LOWEST NODE RSS',
      value: `${nodeLowest.memAfterMb.toFixed(1)} MB`,
      sub: `of ${nodeSalty.length} SaltyAom targets`,
      accent: t.info,
      text: t.info,
    },
  ];

  const W = 980;
  const H = 132;
  const pad = 16;
  const gap = 14;
  const cw = (W - pad * 2 - gap * 3) / 4;
  const ch = H - pad * 2;

  const cardMarkup = cards
    .map((c, idx) => {
      const x = pad + idx * (cw + gap);
      const y = pad;
      return [
        `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="12" fill="${t.panel}" stroke="${t.border}"/>`,
        `<rect x="${x + 10}" y="${y}" width="${cw - 20}" height="3" rx="1.5" fill="${c.accent}"/>`,
        `<text x="${x + 16}" y="${y + 26}" font-family="${MONO}" font-size="10.5" font-weight="700" letter-spacing="0.8" fill="${c.text}">${esc(c.label)}</text>`,
        `<text x="${x + 16}" y="${y + 62}" font-family="${SANS}" font-size="30" font-weight="800" letter-spacing="-0.8" fill="${t.fg}">${esc(c.value)}</text>`,
        `<text x="${x + 16}" y="${y + 84}" font-family="${SANS}" font-size="12" fill="${t.fgMuted}">${esc(c.sub)}</text>`,
      ].join('');
    })
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="NextRush v5 headline metrics: 99.4% raw Bun, #1 framework in Bun Stress, 1.33x faster than NestJS 12, and 127.1 MB lowest Node RSS">`,
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="16" fill="${t.bg}" stroke="${t.border}"/>`,
    cardMarkup,
    `</svg>`,
  ].join('');
}

export function generateAllReadmeSvgs(dataPath = DATA_PATH): { path: string; content: string }[] {
  const data = JSON.parse(readFileSync(dataPath, 'utf8')) as V5Dataset;
  return [
    { path: join(OUT_DIR, 'readme-highlights-dark.svg'), content: buildHighlightsSvg(data, DARK) },
    { path: join(OUT_DIR, 'readme-highlights-light.svg'), content: buildHighlightsSvg(data, LIGHT) },
    { path: join(OUT_DIR, 'readme-benchmarks-dark.svg'), content: buildMainSvg(data, DARK) },
    { path: join(OUT_DIR, 'readme-benchmarks-light.svg'), content: buildMainSvg(data, LIGHT) },
    { path: join(OUT_DIR, 'readme-community-dark.svg'), content: buildCommunitySvg(data, DARK) },
    { path: join(OUT_DIR, 'readme-community-light.svg'), content: buildCommunitySvg(data, LIGHT) },
  ];
}

if (import.meta.main) {
  const checkOnly = process.argv.includes('--check');
  const outputs = generateAllReadmeSvgs();
  if (checkOnly) {
    const stale: string[] = [];
    for (const out of outputs) {
      let current = '';
      try {
        current = readFileSync(out.path, 'utf8');
      } catch {
        stale.push(out.path);
        continue;
      }
      if (current !== out.content) stale.push(out.path);
    }
    if (stale.length > 0) {
      console.error(`README SVGs out of sync (${stale.length}):\n${stale.join('\n')}\nRun: bun scripts/generate-readme-svgs.ts`);
      process.exit(1);
    }
    console.log(`README SVGs up to date (${outputs.length} files).`);
  } else {
    mkdirSync(OUT_DIR, { recursive: true });
    for (const out of outputs) {
      writeFileSync(out.path, out.content, 'utf8');
    }
    console.log(`Generated ${outputs.length} README benchmark SVGs in docs/assets/.`);
  }
}
