'use client';

import { useMemo, useState } from 'react';
import { buildRankedBarsSvg } from './export-svg-builders';
import { slugifyFilename } from './export-utils';
import { BENCHMARK_V5, fmtRps, frameworkTone, isNextRushId, type FastifyRow } from './types';
import { VisualCardActions, VisualFullscreenModal } from './visual-card-actions';

type EndpointMode = 'get' | 'post';
type TierFilter = 'full' | 'all' | 'minimal';
type SortMode = 'rps' | 'p99';

const TIER_LABEL: Record<string, string> = {
  baseline: 'Raw baseline',
  minimal: 'Minimal router',
  full: 'Full framework',
  specialized: 'Specialized',
};

function FastifyRankedBars({
  filtered,
  sortBy,
  tier,
  query,
}: {
  readonly filtered: readonly FastifyRow[];
  readonly sortBy: SortMode;
  readonly tier: TierFilter;
  readonly query: string;
}) {
  const maxRps = Math.max(...filtered.map((r) => r.rps), 1);
  const maxP99 = Math.max(...filtered.map((r) => r.p99Ms), 1);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
      <div className="hidden grid-cols-[215px_1fr_210px] items-center border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-2 font-mono text-[10.5px] font-semibold text-[var(--ds-fg-subtle)] sm:grid">
        <span>Rank · Framework</span>
        <div className="flex justify-between pr-2">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
        <span className="text-right">Throughput · p99 Latency</span>
      </div>

      <div className="divide-y divide-[var(--ds-line-subtle)]">
        {filtered.map((row, idx) => {
          const tone = frameworkTone(row.id);
          const highlight = isNextRushId(row.id);
          const barPct =
            sortBy === 'rps'
              ? Math.max(2, (row.rps / maxRps) * 100)
              : Math.max(3, (row.p99Ms / maxP99) * 100);

          return (
            <div
              key={row.id}
              className="grid grid-cols-1 items-center gap-2.5 px-4 py-2.5 sm:grid-cols-[215px_1fr_210px]"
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
                {tier === 'all' ? (
                  <span className="hidden rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--ds-fg-subtle)] lg:inline">
                    {TIER_LABEL[row.tier]}
                  </span>
                ) : null}
              </div>

              <div className="relative h-5 overflow-hidden rounded-md bg-[var(--ds-code)]">
                <div
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[var(--ds-line-subtle)]"
                  aria-hidden
                />
                <div
                  className="h-full rounded-md transition-all duration-300"
                  style={{
                    width: `${barPct}%`,
                    background: tone.bar,
                    opacity: highlight ? 0.94 : 0.72,
                  }}
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 whitespace-nowrap font-mono text-xs tabular-nums">
                <span
                  className="font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  {fmtRps(row.rps)}
                  <span className="ml-0.5 text-[10.5px] font-normal text-[var(--ds-fg-subtle)]">
                    /s
                  </span>
                </span>
                <span className="rounded bg-[var(--ds-card)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ds-fg-muted)]">
                  p99 {row.p99Ms}ms
                </span>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-[var(--ds-fg-muted)]">
            No frameworks match &quot;{query}&quot;.
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function FastifySuiteExplorer() {
  const [endpoint, setEndpoint] = useState<EndpointMode>('get');
  const [tier, setTier] = useState<TierFilter>('full');
  const [sortBy, setSortBy] = useState<SortMode>('rps');
  const [query, setQuery] = useState('');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const dataset = BENCHMARK_V5.fastifySuite;
  const sourceRows = endpoint === 'get' ? dataset.get : dataset.post;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = sourceRows.filter((row) => {
      if (tier === 'full' && row.tier !== 'full') return false;
      if (tier === 'minimal' && row.tier !== 'minimal' && row.tier !== 'baseline') return false;
      if (q && !row.id.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => (sortBy === 'rps' ? b.rps - a.rps : a.p99Ms - b.p99Ms));
  }, [sourceRows, tier, sortBy, query]);

  const getNextRushClass = dataset.get.find((r) => r.id === 'nextrush-class');
  const getNextRush = dataset.get.find((r) => r.id === 'nextrush');
  const getFastify = dataset.get.find((r) => r.id === 'fastify');
  const postNextRushClass = dataset.post.find((r) => r.id === 'nextrush-class');

  const tierTitle =
    tier === 'full' ? 'Full Frameworks' : tier === 'minimal' ? 'Minimal / Raw' : 'All Targets';
  const endpointTitle = endpoint === 'get' ? 'GET / JSON Hello' : 'POST / JSON Echo';

  const buildExportSvg = () =>
    buildRankedBarsSvg({
      meta: {
        eyebrow: 'Community Suite · fastify/benchmarks (Node.js)',
        title: `${endpointTitle} — ${tierTitle}`,
        badges: [
          'Node.js',
          `-c ${dataset.meta.connections} -p ${dataset.meta.pipelining} -d ${dataset.meta.durationSec}s`,
          tierTitle,
          sortBy === 'rps' ? 'Sorted by Throughput' : 'Sorted by p99 Latency',
        ],
        footerLeft: `fastify/benchmarks · ${dataset.meta.machine} · ${dataset.meta.tool} · 0 socket/HTTP errors`,
      },
      rows: filtered.map((row, idx) => ({
        id: row.id,
        rank: idx + 1,
        label: row.id,
        badge: tier === 'all' ? TIER_LABEL[row.tier] : undefined,
        value: sortBy === 'rps' ? row.rps : row.p99Ms,
        primaryText: `${fmtRps(row.rps)} req/s`,
        secondaryText: `p99 ${row.p99Ms}ms`,
        tertiaryText: '0 errors',
      })),
      maxVal: Math.max(...filtered.map((r) => (sortBy === 'rps' ? r.rps : r.p99Ms)), 1),
      lowerIsBetter: sortBy === 'p99',
    });

  const exportFilename = slugifyFilename(['nextrush-v5', 'fastify-suite', endpoint, tier, sortBy]);

  return (
    <div className="not-prose space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div
          className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 shadow-[var(--ds-shadow-l2)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-cls)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            GET / · #1 Full Framework
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-cls-text)]">
            {getNextRushClass ? fmtRps(getNextRushClass.rps) : 'n/a'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            nextrush-class · p99 {getNextRushClass?.p99Ms}ms · 0 errs
          </div>
        </div>

        <div
          className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 shadow-[var(--ds-shadow-l2)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-fn)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            GET / · #2 Full Framework
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-fn-text)]">
            {getNextRush ? fmtRps(getNextRush.rps) : 'n/a'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            nextrush · ahead of Fastify ({getFastify ? fmtRps(getFastify.rps) : 'n/a'})
          </div>
        </div>

        <div
          className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 shadow-[var(--ds-shadow-l2)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-ok)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            POST / · #2 Overall
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[var(--ds-ok-text)]">
            {postNextRushClass ? fmtRps(postNextRushClass.rps) : 'n/a'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            nextrush-class · #1 framework behind raw node-http
          </div>
        </div>

        <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 shadow-[var(--ds-shadow-l2)]">
          <div className="text-[11px] font-semibold text-[var(--ds-fg-muted)]">
            Load Configuration
          </div>
          <div className="mt-1 font-mono text-base font-bold text-[var(--ds-fg)]">
            -c {dataset.meta.connections} -p {dataset.meta.pipelining} -d {dataset.meta.durationSec}s
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--ds-fg-subtle)]">
            autocannon · single-machine c8i.2xlarge
          </div>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l3)]">
        <div className="space-y-3 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-fn-text)]">
                fastify/benchmarks · Node.js
              </div>
              <h3 className="mt-0.5 text-base font-bold tracking-tight text-[var(--ds-fg)]">
                {endpointTitle} · {tierTitle}
              </h3>
            </div>

            <VisualCardActions
              buildSvg={buildExportSvg}
              filenameBase={exportFilename}
              onOpenFullscreen={() => setFullscreenOpen(true)}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
                {(
                  [
                    { id: 'get', label: `GET / JSON (${dataset.get.length})` },
                    { id: 'post', label: `POST / Echo (${dataset.post.length})` },
                  ] as const
                ).map((tab) => {
                  const active = endpoint === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setEndpoint(tab.id)}
                      className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs transition-all ${
                        active ? 'font-bold shadow-xs' : 'font-semibold hover:bg-[var(--ds-elevated)]'
                      }`}
                      style={{
                        background: active ? 'var(--ds-fn-wash)' : 'transparent',
                        borderColor: active ? 'var(--ds-fn-border)' : 'transparent',
                        color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                {(
                  [
                    { id: 'full', label: 'Full Frameworks' },
                    { id: 'all', label: 'All Targets' },
                    { id: 'minimal', label: 'Minimal / Raw' },
                  ] as const
                ).map((tab) => {
                  const active = tier === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTier(tab.id)}
                      className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs transition-all ${
                        active ? 'font-bold' : 'font-semibold hover:bg-[var(--ds-elevated)]'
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
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <button
                  type="button"
                  aria-pressed={sortBy === 'rps'}
                  onClick={() => setSortBy('rps')}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs ${
                    sortBy === 'rps' ? 'font-bold' : 'font-semibold'
                  }`}
                  style={{
                    background: sortBy === 'rps' ? 'var(--ds-fn-wash)' : 'transparent',
                    borderColor: sortBy === 'rps' ? 'var(--ds-fn-border)' : 'transparent',
                    color: sortBy === 'rps' ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                  }}
                >
                  Throughput
                </button>
                <button
                  type="button"
                  aria-pressed={sortBy === 'p99'}
                  onClick={() => setSortBy('p99')}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs ${
                    sortBy === 'p99' ? 'font-bold' : 'font-semibold'
                  }`}
                  style={{
                    background: sortBy === 'p99' ? 'var(--ds-fn-wash)' : 'transparent',
                    borderColor: sortBy === 'p99' ? 'var(--ds-fn-border)' : 'transparent',
                    color: sortBy === 'p99' ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                  }}
                >
                  p99 Latency
                </button>
              </div>

              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter framework..."
                aria-label="Filter framework"
                className="h-8 w-40 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs text-[var(--ds-fg)] placeholder:text-[var(--ds-fg-subtle)] focus:border-[var(--ds-focus)] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ds-fg-muted)]">
            <span>
              Showing <strong className="text-[var(--ds-fg)]">{filtered.length}</strong> of{' '}
              {sourceRows.length} targets ·{' '}
              {sortBy === 'rps' ? 'Higher req/s is better' : 'Lower p99 latency is better'}
            </span>
            <span>All runs recorded 0 socket/HTTP errors</span>
          </div>

          <FastifyRankedBars filtered={filtered} sortBy={sortBy} tier={tier} query={query} />
        </div>
      </section>

      <VisualFullscreenModal
        open={fullscreenOpen}
        title={`fastify/benchmarks — ${endpointTitle} (${tierTitle})`}
        subtitle={`${dataset.meta.machine} · ${dataset.meta.tool} -c ${dataset.meta.connections} -p ${dataset.meta.pipelining} -d ${dataset.meta.durationSec}s · 0 errors`}
        badges={['Node.js', endpoint.toUpperCase(), tierTitle]}
        onClose={() => setFullscreenOpen(false)}
        buildSvg={buildExportSvg}
        filenameBase={exportFilename}
      >
        <FastifyRankedBars filtered={filtered} sortBy={sortBy} tier={tier} query={query} />
      </VisualFullscreenModal>
    </div>
  );
}
