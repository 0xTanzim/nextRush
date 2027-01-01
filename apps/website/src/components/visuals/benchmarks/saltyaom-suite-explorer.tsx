'use client';

import { useMemo, useState } from 'react';
import { buildRankedBarsSvg, buildSaltyAomScatterSvg } from './export-svg-builders';
import { slugifyFilename } from './export-utils';
import {
  BENCHMARK_V5,
  fmtCompactRps,
  fmtRps,
  frameworkTone,
  isNextRushId,
  type SaltyAomRow,
} from './types';
import { VisualCardActions, VisualFullscreenModal } from './visual-card-actions';

type RuntimeFilter = 'bun' | 'node' | 'deno' | 'all';
type MetricKey =
  | 'geomean'
  | 'ping'
  | 'query'
  | 'body'
  | 'video'
  | 'memAfterMb'
  | 'startupMs'
  | 'bundleKb';
type ViewMode = 'bars' | 'scatter';

interface MetricMeta {
  readonly key: MetricKey;
  readonly label: string;
  readonly sub: string;
  readonly lowerIsBetter: boolean;
  readonly format: (row: SaltyAomRow) => string;
  readonly value: (row: SaltyAomRow) => number | null;
}

const METRICS: readonly MetricMeta[] = [
  {
    key: 'geomean',
    label: 'Geomean',
    sub: '4-endpoint req/s',
    lowerIsBetter: false,
    format: (r) => `${fmtRps(r.geomean)} req/s`,
    value: (r) => r.geomean,
  },
  {
    key: 'ping',
    label: 'Ping',
    sub: 'GET / req/s',
    lowerIsBetter: false,
    format: (r) => `${fmtRps(r.ping)} req/s`,
    value: (r) => r.ping,
  },
  {
    key: 'query',
    label: 'Query',
    sub: 'Param + query req/s',
    lowerIsBetter: false,
    format: (r) => `${fmtRps(r.query)} req/s`,
    value: (r) => r.query,
  },
  {
    key: 'body',
    label: 'Body',
    sub: 'POST JSON req/s',
    lowerIsBetter: false,
    format: (r) => `${fmtRps(r.body)} req/s`,
    value: (r) => r.body,
  },
  {
    key: 'video',
    label: 'Video',
    sub: 'File stream req/s',
    lowerIsBetter: false,
    format: (r) => `${r.video.toFixed(1)} req/s`,
    value: (r) => r.video,
  },
  {
    key: 'memAfterMb',
    label: 'Memory RSS',
    sub: 'After-load MB',
    lowerIsBetter: true,
    format: (r) => `${r.memAfterMb.toFixed(1)} MB`,
    value: (r) => r.memAfterMb,
  },
  {
    key: 'startupMs',
    label: 'Startup',
    sub: 'Cold start ms',
    lowerIsBetter: true,
    format: (r) => `${r.startupMs.toFixed(1)} ms`,
    value: (r) => r.startupMs,
  },
  {
    key: 'bundleKb',
    label: 'Bundle',
    sub: 'Output size',
    lowerIsBetter: true,
    format: (r) =>
      r.bundleKb === null
        ? 'n/a'
        : r.bundleKb >= 1024
          ? `${(r.bundleKb / 1024).toFixed(2)} MB`
          : `${r.bundleKb.toFixed(1)} KB`,
    value: (r) => r.bundleKb,
  },
];

function fmtBundle(kb: number | null): string {
  if (kb === null) return 'n/a';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)}MB` : `${Math.round(kb)}KB`;
}

function SpeedMemoryScatter({
  rows,
  runtimeLabel,
}: {
  readonly rows: readonly SaltyAomRow[];
  readonly runtimeLabel: string;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const maxRps = Math.max(...rows.map((r) => r.geomean), 1) * 1.1;
  const maxMem = Math.max(...rows.map((r) => r.memAfterMb), 1) * 1.1;
  const minMem = Math.max(0, Math.min(...rows.map((r) => r.memAfterMb)) * 0.8);

  const width = 680;
  const height = 290;
  const padL = 62;
  const padR = 28;
  const padT = 22;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (mem: number) =>
    padL + ((mem - minMem) / Math.max(1, maxMem - minMem)) * plotW;
  const yFor = (rps: number) => padT + plotH - (rps / maxRps) * plotH;

  const hovered = rows.find((r) => `${r.runtime}:${r.id}` === hoveredId) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ds-fg-muted)]">
        <span>
          <strong className="text-[var(--ds-fg)]">Top-left is best:</strong> higher Geomean
          throughput with lower after-load RSS memory ({runtimeLabel}).
        </span>
        {hovered ? (
          <span className="rounded-md border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-fn-text)]">
            {hovered.id} ({hovered.runtime}) · {fmtRps(hovered.geomean)} req/s ·{' '}
            {hovered.memAfterMb} MB RSS · {hovered.startupMs}ms start
          </span>
        ) : (
          <span>Hover any point to inspect exact metrics</span>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-4">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[440px]"
          role="img"
          aria-label="Speed versus memory scatter plot"
        >
          <rect
            x={padL}
            y={padT}
            width={plotW * 0.45}
            height={plotH * 0.48}
            rx={6}
            fill="var(--ds-ok-wash)"
          />
          <text
            x={padL + 10}
            y={padT + 16}
            fontSize="10"
            fontWeight="700"
            fill="var(--ds-ok-text)"
          >
            High Speed · Low Memory
          </text>

          {[0, 0.25, 0.5, 0.75, 1].map((f, i) => {
            const y = padT + plotH - f * plotH;
            const val = f * maxRps;
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--ds-line-subtle)"
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-subtle)"
                >
                  {fmtCompactRps(val)}
                </text>
              </g>
            );
          })}

          {[0, 0.25, 0.5, 0.75, 1].map((f, i) => {
            const x = padL + f * plotW;
            const mem = minMem + f * (maxMem - minMem);
            return (
              <g key={i}>
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={height - padB}
                  stroke="var(--ds-line-subtle)"
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                />
                <text
                  x={x}
                  y={height - padB + 16}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-subtle)"
                >
                  {Math.round(mem)} MB
                </text>
              </g>
            );
          })}

          <text
            x={padL + plotW / 2}
            y={height - 6}
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="var(--ds-fg-muted)"
          >
            After-Load RSS Memory (MB, lower is better)
          </text>

          {rows.map((row) => {
            const key = `${row.runtime}:${row.id}`;
            const tone = frameworkTone(row.id);
            const highlight = isNextRushId(row.id);
            const cx = xFor(row.memAfterMb);
            const cy = yFor(row.geomean);
            const isActive = hoveredId === key;

            return (
              <g
                key={key}
                onMouseEnter={() => setHoveredId(key)}
                onMouseLeave={() => setHoveredId(null)}
                style={{ cursor: 'pointer' }}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={highlight ? 7 : isActive ? 6.5 : 4.8}
                  fill={tone.bar}
                  fillOpacity={highlight || isActive ? 0.95 : 0.65}
                  stroke="var(--ds-card)"
                  strokeWidth={highlight ? 2 : 1.2}
                >
                  <title>{`${row.id} (${row.runtime}): ${fmtRps(row.geomean)} req/s, ${row.memAfterMb} MB RSS`}</title>
                </circle>
                {(highlight ||
                  isActive ||
                  row.id === 'fastify' ||
                  row.id === 'hono' ||
                  row.id === 'elysia' ||
                  row.id === 'nest') &&
                  (() => {
                    const dx = row.id === 'fastify' || row.id === 'hono' ? 0 : 9;
                    const dy = row.id === 'fastify' ? -10 : row.id === 'hono' ? 14 : 3.5;
                    const anchor =
                      row.id === 'fastify' || row.id === 'hono' ? 'middle' : 'start';
                    return (
                      <text
                        x={cx + dx}
                        y={cy + dy}
                        textAnchor={anchor}
                        fontSize="10"
                        fontWeight={highlight ? '700' : '600'}
                        fontFamily="var(--ds-font-mono)"
                        fill={highlight ? tone.text : 'var(--ds-fg-secondary)'}
                      >
                        {row.id}
                      </text>
                    );
                  })()}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function SaltyAomRankedBars({
  sortedRows,
  activeMetric,
  maxMetricVal,
  runtime,
}: {
  readonly sortedRows: readonly SaltyAomRow[];
  readonly activeMetric: MetricMeta;
  readonly maxMetricVal: number;
  readonly runtime: RuntimeFilter;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
      <div className="hidden grid-cols-[215px_1fr_130px_190px] items-center border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-2 font-mono text-[10.5px] font-semibold text-[var(--ds-fg-subtle)] sm:grid">
        <span>Rank · Framework</span>
        <div className="flex justify-between pr-2">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
        <span className="text-right">{activeMetric.label}</span>
        <span className="text-right">RSS · Startup · Bundle</span>
      </div>

      <div className="divide-y divide-[var(--ds-line-subtle)]">
        {sortedRows.map((row, idx) => {
          const tone = frameworkTone(row.id);
          const highlight = isNextRushId(row.id);
          const rawVal = activeMetric.value(row);
          const barPct = rawVal === null ? 0 : Math.max(2, (rawVal / maxMetricVal) * 100);

          return (
            <div
              key={`${row.runtime}:${row.id}`}
              className="grid grid-cols-1 items-center gap-2.5 px-4 py-2.5 sm:grid-cols-[215px_1fr_130px_190px]"
              style={{ background: highlight ? tone.wash : 'transparent' }}
            >
              <div className="flex items-center gap-2 truncate">
                <span
                  className="inline-flex h-5 w-7 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold"
                  style={{
                    background: highlight ? 'var(--ds-card)' : 'var(--ds-code)',
                    color: highlight ? tone.text : 'var(--ds-fg-muted)',
                  }}
                >
                  #{idx + 1}
                </span>
                <span
                  className="truncate text-[13px] font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  {row.id}
                </span>
                {runtime === 'all' ? (
                  <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1 font-mono text-[9.5px] font-semibold text-[var(--ds-fg-subtle)]">
                    {row.runtime}
                  </span>
                ) : null}
                {row.usesStaticRoutes ? (
                  <span
                    title="Uses Bun.serve({ routes }) static dispatch, bypassing Web Standard fetch()"
                    className="rounded border border-[var(--ds-warn-border)] bg-[var(--ds-warn-wash)] px-1 font-mono text-[9.5px] font-bold text-[var(--ds-warn-text)]"
                  >
                    routes
                  </span>
                ) : null}
              </div>

              <div className="relative h-5 overflow-hidden rounded-md bg-[var(--ds-code)]">
                <div
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[var(--ds-line-subtle)]"
                  aria-hidden
                />
                {rawVal !== null ? (
                  <div
                    className="h-full rounded-md transition-all duration-300"
                    style={{
                      width: `${barPct}%`,
                      background: tone.bar,
                      opacity: highlight ? 0.94 : 0.72,
                    }}
                  />
                ) : null}
              </div>

              <div className="text-right font-mono text-xs font-bold tabular-nums">
                <span style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}>
                  {activeMetric.format(row)}
                </span>
              </div>

              <div className="hidden text-right font-mono text-[11px] tabular-nums text-[var(--ds-fg-muted)] sm:block">
                <span>{row.memAfterMb.toFixed(0)}MB</span>
                <span className="mx-1 text-[var(--ds-line-strong)]">·</span>
                <span>{row.startupMs.toFixed(0)}ms</span>
                <span className="mx-1 text-[var(--ds-line-strong)]">·</span>
                <span>{fmtBundle(row.bundleKb)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SaltyAomSuiteExplorer() {
  const [runtime, setRuntime] = useState<RuntimeFilter>('node');
  const [metricKey, setMetricKey] = useState<MetricKey>('geomean');
  const [viewMode, setViewMode] = useState<ViewMode>('bars');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const dataset = BENCHMARK_V5.saltyaomSuite;
  const activeMetric = METRICS.find((m) => m.key === metricKey) ?? METRICS[0];

  const scopedRows = useMemo(() => {
    return dataset.rows.filter((r) => runtime === 'all' || r.runtime === runtime);
  }, [dataset.rows, runtime]);

  const sortedRows = useMemo(() => {
    return [...scopedRows].sort((a, b) => {
      const av = activeMetric.value(a);
      const bv = activeMetric.value(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return activeMetric.lowerIsBetter ? av - bv : bv - av;
    });
  }, [scopedRows, activeMetric]);

  const maxMetricVal = useMemo(() => {
    const vals = sortedRows
      .map((r) => activeMetric.value(r))
      .filter((v): v is number => v !== null);
    return Math.max(...vals, 1);
  }, [sortedRows, activeMetric]);

  const nodeNextRush = dataset.rows.find((r) => r.runtime === 'node' && r.id === 'nextrush');
  const nodeClass = dataset.rows.find((r) => r.runtime === 'node' && r.id === 'nextrush-class');
  const nodeNest = dataset.rows.find((r) => r.runtime === 'node' && r.id === 'nest');
  const bunNextRush = dataset.rows.find((r) => r.runtime === 'bun' && r.id === 'nextrush');
  const bunHono = dataset.rows.find((r) => r.runtime === 'bun' && r.id === 'hono');

  const runtimeLabel =
    runtime === 'all'
      ? 'All 32 Targets (Bun · Node · Deno)'
      : runtime === 'node'
        ? 'Node.js (15 Targets)'
        : runtime === 'bun'
          ? 'Bun (11 Targets)'
          : 'Deno (6 Targets)';

  const buildExportSvg = () => {
    const footerLeft = `SaltyAom/bun-http-framework-benchmark (Mode 1 Full) · ${dataset.meta.machine} · ${dataset.meta.tool}`;
    if (viewMode === 'scatter') {
      return buildSaltyAomScatterSvg({
        meta: {
          eyebrow: 'Community Suite · SaltyAom Speed vs Memory',
          title: `Geomean Throughput vs After-Load RSS (${runtimeLabel})`,
          badges: [runtimeLabel, 'bombardier Mode 1 Full', 'Top-Left = Faster + Lower RAM'],
          footerLeft,
        },
        rows: scopedRows,
      });
    }
    return buildRankedBarsSvg({
      meta: {
        eyebrow: 'Community Suite · SaltyAom HTTP Benchmark',
        title: `${runtimeLabel} — ${activeMetric.label} (${activeMetric.sub})`,
        badges: [
          runtimeLabel,
          activeMetric.label,
          activeMetric.lowerIsBetter ? 'Lower is better' : 'Higher is better',
          'bombardier Mode 1 Full',
        ],
        footerLeft,
      },
      rows: sortedRows.map((row, idx) => ({
        id: row.id,
        rank: idx + 1,
        label: runtime === 'all' ? `${row.id} (${row.runtime})` : row.id,
        badge: row.usesStaticRoutes ? 'routes' : undefined,
        value: activeMetric.value(row) ?? 0,
        primaryText: activeMetric.format(row),
        secondaryText: `${row.memAfterMb.toFixed(1)} MB RSS`,
        tertiaryText: `${row.startupMs.toFixed(1)}ms start · ${fmtBundle(row.bundleKb)}`,
      })),
      maxVal: maxMetricVal,
      lowerIsBetter: activeMetric.lowerIsBetter,
    });
  };

  const exportFilename = slugifyFilename([
    'nextrush-v5',
    'saltyaom',
    runtime,
    viewMode === 'scatter' ? 'speed-vs-memory' : activeMetric.key,
  ]);

  return (
    <div className="not-prose space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setRuntime('node');
            setMetricKey('memAfterMb');
            setViewMode('bars');
          }}
          className="cursor-pointer rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 text-left shadow-[var(--ds-shadow-l2)] transition-colors hover:border-[var(--ds-ok-border)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-ok)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            Node Lowest After-Load RSS
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-ok-text)]">
            {nodeNextRush?.memAfterMb.toFixed(1)} MB
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            nextrush · #1 lowest of all 15 Node targets
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setRuntime('node');
            setMetricKey('geomean');
            setViewMode('bars');
          }}
          className="cursor-pointer rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 text-left shadow-[var(--ds-shadow-l2)] transition-colors hover:border-[var(--ds-cls-border)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-cls)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            Node Class vs NestJS
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-cls-text)]">
            {nodeClass && nodeNest ? `${(nodeClass.geomean / nodeNest.geomean).toFixed(2)}×` : 'n/a'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            {nodeClass ? fmtRps(nodeClass.geomean) : ''} vs Nest{' '}
            {nodeNest ? fmtRps(nodeNest.geomean) : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setRuntime('bun');
            setMetricKey('geomean');
            setViewMode('bars');
          }}
          className="cursor-pointer rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 text-left shadow-[var(--ds-shadow-l2)] transition-colors hover:border-[var(--ds-bun-border)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-bun)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            Bun Geomean (vs Hono)
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-bun-text)]">
            {bunNextRush ? fmtRps(bunNextRush.geomean) : 'n/a'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            Ahead of Hono ({bunHono ? fmtRps(bunHono.geomean) : 'n/a'}) · Ping 175.5k
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setRuntime('node');
            setViewMode('scatter');
          }}
          className="cursor-pointer rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 text-left shadow-[var(--ds-shadow-l2)] transition-colors hover:border-[var(--ds-fn-border)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-fn)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            Mode 1 Full Coverage
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-fn-text)]">
            {dataset.meta.totalTargets} / {dataset.meta.totalTargets}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            All targets verified · Speed vs RSS plot
          </div>
        </button>
      </div>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l3)]">
        <div className="space-y-3.5 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-bun-text)]">
                SaltyAom Community Suite · {runtimeLabel}
              </div>
              <h3 className="mt-0.5 text-base font-bold tracking-tight text-[var(--ds-fg)]">
                {viewMode === 'scatter'
                  ? 'Speed vs Memory Footprint (Geomean RPS vs After-Load RSS)'
                  : `Ranked by ${activeMetric.label} (${activeMetric.sub})`}
              </h3>
            </div>

            <VisualCardActions
              buildSvg={buildExportSvg}
              filenameBase={exportFilename}
              onOpenFullscreen={() => setFullscreenOpen(true)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
              {(
                [
                  { id: 'bun', label: 'Bun (11)' },
                  { id: 'node', label: 'Node (15)' },
                  { id: 'deno', label: 'Deno (6)' },
                  { id: 'all', label: 'All (32)' },
                ] as const
              ).map((tab) => {
                const active = runtime === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRuntime(tab.id)}
                    className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs transition-all ${
                      active ? 'font-bold shadow-xs' : 'font-semibold hover:bg-[var(--ds-elevated)]'
                    }`}
                    style={{
                      background: active ? 'var(--ds-bun-wash)' : 'transparent',
                      borderColor: active ? 'var(--ds-bun-border)' : 'transparent',
                      color: active ? 'var(--ds-bun-text)' : 'var(--ds-fg-secondary)',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'bars'}
                onClick={() => setViewMode('bars')}
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs ${
                  viewMode === 'bars' ? 'font-bold' : 'font-semibold'
                }`}
                style={{
                  background: viewMode === 'bars' ? 'var(--ds-fn-wash)' : 'transparent',
                  borderColor: viewMode === 'bars' ? 'var(--ds-fn-border)' : 'transparent',
                  color: viewMode === 'bars' ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                }}
              >
                Ranked Bars
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'scatter'}
                onClick={() => setViewMode('scatter')}
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs ${
                  viewMode === 'scatter' ? 'font-bold' : 'font-semibold'
                }`}
                style={{
                  background: viewMode === 'scatter' ? 'var(--ds-fn-wash)' : 'transparent',
                  borderColor: viewMode === 'scatter' ? 'var(--ds-fn-border)' : 'transparent',
                  color: viewMode === 'scatter' ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                }}
              >
                Speed vs Memory
              </button>
            </div>
          </div>

          {viewMode === 'bars' ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--ds-line-subtle)] pt-3">
              <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Metric:
              </span>
              {METRICS.map((m) => {
                const active = m.key === metricKey;
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMetricKey(m.key)}
                    className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs transition-all ${
                      active ? 'font-bold' : 'font-semibold hover:bg-[var(--ds-elevated)]'
                    }`}
                    style={{
                      background: active ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                      borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                      color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="p-5">
          {viewMode === 'bars' ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ds-fg-muted)]">
                <span>
                  Sorted by <strong className="text-[var(--ds-fg)]">{activeMetric.label}</strong> (
                  {activeMetric.lowerIsBetter ? 'lower is better' : 'higher is better'})
                </span>
                <span>
                  Bun targets marked <code>routes</code> use <code>{'Bun.serve({ routes })'}</code>{' '}
                  bypassing <code>fetch()</code>
                </span>
              </div>
              <SaltyAomRankedBars
                sortedRows={sortedRows}
                activeMetric={activeMetric}
                maxMetricVal={maxMetricVal}
                runtime={runtime}
              />
            </>
          ) : (
            <SpeedMemoryScatter rows={scopedRows} runtimeLabel={runtimeLabel} />
          )}
        </div>
      </section>

      <VisualFullscreenModal
        open={fullscreenOpen}
        title={
          viewMode === 'scatter'
            ? `SaltyAom Speed vs Memory — ${runtimeLabel}`
            : `SaltyAom ${activeMetric.label} — ${runtimeLabel}`
        }
        subtitle={`${dataset.meta.machine} · ${dataset.meta.tool} · Mode 1 Full`}
        badges={[runtimeLabel, viewMode === 'scatter' ? 'Speed vs RSS' : activeMetric.label]}
        onClose={() => setFullscreenOpen(false)}
        buildSvg={buildExportSvg}
        filenameBase={exportFilename}
      >
        {viewMode === 'bars' ? (
          <SaltyAomRankedBars
            sortedRows={sortedRows}
            activeMetric={activeMetric}
            maxMetricVal={maxMetricVal}
            runtime={runtime}
          />
        ) : (
          <SpeedMemoryScatter rows={scopedRows} runtimeLabel={runtimeLabel} />
        )}
      </VisualFullscreenModal>
    </div>
  );
}
