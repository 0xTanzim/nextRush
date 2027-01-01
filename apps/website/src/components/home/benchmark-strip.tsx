import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { BENCHMARK_V5 } from '@/components/visuals/benchmarks/types';

function requireRow<T extends { readonly id: string }>(
  rows: readonly T[],
  id: string,
  label: string,
): T {
  const found = rows.find((row) => row.id === id);
  if (!found) {
    throw new Error(`BenchmarkStrip: missing row "${id}" in ${label}`);
  }
  return found;
}

const bunFnSuite = BENCHMARK_V5.nextrushSuites['bun-fn'];
const bunFnNextRush = requireRow(bunFnSuite.overall, 'nextrush-bun', 'bun-fn');
const bunFnHono = requireRow(bunFnSuite.overall, 'hono-bun', 'bun-fn');

const bunStressSuite = BENCHMARK_V5.nextrushSuites['bun-stress'];
const bunStressNextRush = requireRow(bunStressSuite.overall, 'nextrush-bun', 'bun-stress');
const bunStressElysia = requireRow(bunStressSuite.overall, 'elysia-bun', 'bun-stress');

const nodeClassSuite = BENCHMARK_V5.nextrushSuites['node-class'];
const nodeClassNextRush = requireRow(nodeClassSuite.overall, 'nextrush-node-class', 'node-class');
const nodeClassNest = requireRow(nodeClassSuite.overall, 'nestjs-node', 'node-class');
const classVsNestRatio = nodeClassNextRush.ratio / nodeClassNest.ratio;

const fastifyGetFull = BENCHMARK_V5.fastifySuite.get.filter((row) => row.tier === 'full');
const fastifyLeader = fastifyGetFull[0];
if (!fastifyLeader) {
  throw new Error('BenchmarkStrip: missing full-framework rows in fastifySuite.get');
}
const saltyNodeRows = BENCHMARK_V5.saltyaomSuite.rows.filter((row) => row.runtime === 'node');
const saltyNodeLowest = saltyNodeRows.reduce((best, cur) =>
  cur.memAfterMb < best.memAfterMb ? cur : best,
);

const cards = [
  {
    eyebrow: `Bun Release · ${bunFnSuite.primaryConnection}c`,
    metric: `${(bunFnNextRush.ratio * 100).toFixed(1)}%`,
    metricSuffix: 'of raw Bun',
    detail: `${bunFnNextRush.ratio.toFixed(3)}× vs Hono ${bunFnHono.ratio.toFixed(3)}×`,
    href: '/docs/benchmarks',
    accentVar: '--ds-bun',
    textVar: '--ds-bun-text',
    washVar: '--ds-bun-wash',
  },
  {
    eyebrow: `Bun Stress · ${bunStressSuite.primaryConnection}c`,
    metric: `${bunStressNextRush.ratio.toFixed(3)}×`,
    metricSuffix: `${bunStressNextRush.wins} wins`,
    detail: `#1 framework · Elysia ${bunStressElysia.ratio.toFixed(3)}×`,
    href: '/docs/benchmarks',
    accentVar: '--ds-ok',
    textVar: '--ds-ok-text',
    washVar: '--ds-ok-wash',
  },
  {
    eyebrow: `Node Class/DI · ${nodeClassSuite.primaryConnection}c`,
    metric: `${classVsNestRatio.toFixed(2)}×`,
    metricSuffix: 'vs NestJS 12',
    detail: `${nodeClassNextRush.ratio.toFixed(3)}× vs ${nodeClassNest.ratio.toFixed(3)}× raw`,
    href: '/docs/benchmarks',
    accentVar: '--ds-cls',
    textVar: '--ds-cls-text',
    washVar: '--ds-cls-wash',
  },
  {
    eyebrow: 'Community Suites',
    metric: `${saltyNodeLowest.memAfterMb.toFixed(1)} MB`,
    metricSuffix: 'lowest RSS',
    detail: `SaltyAom (${saltyNodeRows.length} Node) · Fastify #1 ${(fastifyLeader.rps / 1000).toFixed(1)}k`,
    href: '/docs/benchmarks/saltyaom-suite',
    accentVar: '--ds-info',
    textVar: '--ds-info-text',
    washVar: '--ds-info-wash',
  },
] as const;

export function BenchmarkStrip({ compact = false }: { readonly compact?: boolean }) {
  return (
    <section
      aria-labelledby={compact ? undefined : 'v5-benchmarks-heading'}
      aria-label={compact ? 'NextRush v5 measured benchmark snapshot' : undefined}
      className={compact ? 'not-prose my-5' : 'relative bg-surface-band-soft py-10 md:py-12'}
    >
      <div className={compact ? '' : 'container mx-auto px-4'}>
        <div className={compact ? '' : 'mx-auto max-w-6xl'}>
          {!compact ? (
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="mb-1 font-mono text-xs font-semibold uppercase tracking-[0.12em] text-[var(--ds-fg-muted)]">
                  Measured on NextRush {bunFnSuite.nextrushVersion}
                </p>
                <h2
                  id="v5-benchmarks-heading"
                  className="text-xl font-semibold tracking-tight text-[var(--ds-fg)] md:text-2xl"
                >
                  Two-machine &amp; community benchmarks
                </h2>
              </div>
              <Link
                href="/docs/benchmarks"
                className="ds-focus inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--ds-link)] underline-offset-4 hover:text-[var(--ds-link-hover)] hover:underline"
              >
                Explore all benchmarks
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          ) : null}

          <div
            className={
              compact
                ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
                : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4'
            }
          >
            {cards.map((card) => (
              <Link
                key={card.eyebrow}
                href={card.href}
                className="ds-focus group flex flex-col rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4 transition-colors hover:border-[var(--ds-line-strong)]"
              >
                <span
                  className="mb-2.5 inline-flex w-fit rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{
                    color: `var(${card.textVar})`,
                    backgroundColor: `var(${card.washVar})`,
                    border: `1px solid color-mix(in srgb, var(${card.accentVar}) 24%, transparent)`,
                  }}
                >
                  {card.eyebrow}
                </span>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="whitespace-nowrap font-mono text-2xl font-bold tracking-tight text-[var(--ds-fg)] tabular-nums">
                    {card.metric}
                  </span>
                  <span className="text-xs font-medium text-[var(--ds-fg-muted)]">
                    {card.metricSuffix}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                  {card.detail}
                </p>
              </Link>
            ))}
          </div>

          <p className="mt-3 text-xs text-[var(--ds-fg-muted)]">
            Two-machine <code className="font-mono text-[var(--ds-fg-secondary)]">{bunFnSuite.tool}</code> ({bunFnSuite.runsPerCell}×{bunFnSuite.durationSec}s rotated) on {bunFnSuite.hardware}.{' '}
            <Link
              href="/docs/benchmarks/methodology"
              className="text-[var(--ds-link)] underline-offset-4 hover:underline"
            >
              Methodology &amp; raw archive
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
