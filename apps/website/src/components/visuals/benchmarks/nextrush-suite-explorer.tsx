'use client';

import { useMemo, useState } from 'react';
import {
  buildDualScalingCurvesSvg,
  buildDumbbellLatencySvg,
  buildEditorialMatrixSvg,
  buildMatchupSvg,
  buildRadarProfileSvg,
  buildRankedBarsSvg,
} from './export-svg-builders';
import { slugifyFilename } from './export-utils';
import {
  BENCHMARK_V5,
  fmtCompactRps,
  fmtMs,
  fmtRps,
  frameworkTone,
  isNextRushId,
  type BenchmarkFramework,
  type CellMeasurement,
  type NextRushSuiteData,
  type ScenarioInfo,
  type SuiteKey,
} from './types';
import { VisualCardActions, VisualFullscreenModal } from './visual-card-actions';
import { WorkloadPicker } from './workload-picker';

type MatrixMetric = 'rps' | 'p99' | 'ratio';
type MatchupId =
  | 'bun-vs-hono'
  | 'bun-vs-elysia'
  | 'bun-fn-vs-class'
  | 'node-class-vs-nest'
  | 'node-vs-fastify'
  | 'node-vs-hono'
  | 'node-fn-vs-class';
type ScalingSuiteMode = 'stress' | 'release-fn' | 'release-cls';
type FullscreenTarget = null | 'matrix' | 'radar' | 'bars' | 'dumbbell' | 'scaling' | 'matchup';

interface MatchupPreset {
  readonly id: MatchupId;
  readonly runtime: 'bun' | 'node';
  readonly label: string;
  readonly releaseSuiteKey: SuiteKey;
  readonly stressSuiteKey?: SuiteKey;
  readonly defaultConn: number;
  readonly leftId: string;
  readonly rightId: string;
  readonly note: string;
}

const MATCHUPS: readonly MatchupPreset[] = [
  {
    id: 'node-class-vs-nest',
    runtime: 'node',
    label: 'Class/DI vs NestJS 12',
    releaseSuiteKey: 'node-class',
    defaultConn: 256,
    leftId: 'nextrush-node-class',
    rightId: 'nestjs-node',
    note: 'Decorator controllers and dependency injection on Node.js v26 with zero reflect-metadata overhead (Release 64c / 256c).',
  },
  {
    id: 'node-vs-fastify',
    runtime: 'node',
    label: 'NextRush vs Fastify',
    releaseSuiteKey: 'node-fn',
    stressSuiteKey: 'node-stress',
    defaultConn: 256,
    leftId: 'nextrush-node',
    rightId: 'fastify',
    note: 'Head-to-head on Node.js v26 across Release (64c / 256c) and Stress (512c / 1024c) workloads.',
  },
  {
    id: 'node-vs-hono',
    runtime: 'node',
    label: 'NextRush vs Hono',
    releaseSuiteKey: 'node-fn',
    stressSuiteKey: 'node-stress',
    defaultConn: 256,
    leftId: 'nextrush-node',
    rightId: 'hono',
    note: 'Web-Standard frameworks on Node.js v26 across Release (64c / 256c) and Stress (512c / 1024c).',
  },
  {
    id: 'node-fn-vs-class',
    runtime: 'node',
    label: 'Class/DI vs Functional',
    releaseSuiteKey: 'node-class',
    stressSuiteKey: 'node-stress',
    defaultConn: 256,
    leftId: 'nextrush-node-class',
    rightId: 'nextrush-node',
    note: 'Direct cost of adding @Controller decorators and DI on top of NextRush core on Node.js v26.',
  },
  {
    id: 'bun-vs-hono',
    runtime: 'bun',
    label: 'NextRush vs Hono',
    releaseSuiteKey: 'bun-fn',
    stressSuiteKey: 'bun-stress',
    defaultConn: 256,
    leftId: 'nextrush-bun',
    rightId: 'hono-bun',
    note: 'Multi-runtime Web-Standard frameworks running natively on Bun.serve() across 64c to 1024c.',
  },
  {
    id: 'bun-vs-elysia',
    runtime: 'bun',
    label: 'NextRush vs Elysia',
    releaseSuiteKey: 'bun-fn',
    stressSuiteKey: 'bun-stress',
    defaultConn: 1024,
    leftId: 'nextrush-bun',
    rightId: 'elysia-bun',
    note: 'Head-to-head on Bun.serve() from Release (64c / 256c) through heavy 512c / 1024c Stress.',
  },
  {
    id: 'bun-fn-vs-class',
    runtime: 'bun',
    label: 'Class/DI vs Functional',
    releaseSuiteKey: 'bun-class',
    stressSuiteKey: 'bun-stress',
    defaultConn: 256,
    leftId: 'nextrush-bun-class',
    rightId: 'nextrush-bun',
    note: 'Direct cost of adding @Controller decorators and DI on top of NextRush core on Bun.serve().',
  },
];

const CATEGORY_ORDER: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'baseline', label: 'Baseline' },
  { id: 'serialization', label: 'Serialization' },
  { id: 'routing', label: 'Routing' },
  { id: 'parsing', label: 'Parsing' },
  { id: 'realistic', label: 'Realistic API' },
  { id: 'headers', label: 'Headers' },
  { id: 'idiomatic', label: 'Idiomatic' },
];

function SegmentedButton({
  active,
  onClick,
  children,
  accent = 'fn',
  mono = false,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
  readonly accent?: 'fn' | 'cls' | 'bun';
  readonly mono?: boolean;
}) {
  const activeBg =
    accent === 'cls'
      ? 'var(--ds-cls-wash)'
      : accent === 'bun'
        ? 'var(--ds-bun-wash)'
        : 'var(--ds-fn-wash)';
  const activeBorder =
    accent === 'cls'
      ? 'var(--ds-cls-border)'
      : accent === 'bun'
        ? 'var(--ds-bun-border)'
        : 'var(--ds-fn-border)';
  const activeText =
    accent === 'cls'
      ? 'var(--ds-cls-text)'
      : accent === 'bun'
        ? 'var(--ds-bun-text)'
        : 'var(--ds-fn-text)';

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)] ${
        mono ? 'font-mono tabular-nums' : ''
      } ${active ? 'font-bold shadow-xs' : 'font-semibold hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]'}`}
      style={{
        background: active ? activeBg : 'transparent',
        borderColor: active ? activeBorder : 'transparent',
        color: active ? activeText : 'var(--ds-fg-secondary)',
      }}
    >
      {children}
    </button>
  );
}

function orderColumnsForEditorialMatrix(
  frameworks: readonly BenchmarkFramework[],
  track: 'fn' | 'cls' | 'both',
): readonly BenchmarkFramework[] {
  const targets = frameworks.filter((f) => f.role === 'target');
  const orderedTargets =
    track === 'cls'
      ? [...targets].sort((a, b) => (a.track === 'cls' ? -1 : b.track === 'cls' ? 1 : 0))
      : [...targets].sort((a, b) => (a.track === 'fn' ? -1 : b.track === 'fn' ? 1 : 0));
  const comparisons = frameworks.filter((f) => f.role === 'comparison');
  const baselines = frameworks.filter((f) => f.role === 'baseline');
  return [...orderedTargets, ...comparisons, ...baselines];
}

function groupSuiteScenarios(
  scenarios: readonly ScenarioInfo[],
): Array<{ categoryLabel: string; scenarios: ScenarioInfo[] }> {
  const groups: Array<{ categoryLabel: string; scenarios: ScenarioInfo[] }> = [];
  for (const cat of CATEGORY_ORDER) {
    const items =
      cat.id === 'idiomatic'
        ? scenarios.filter((s) => s.fairness === 'idiomatic')
        : scenarios.filter((s) => s.fairness === 'like-for-like' && s.category === cat.id);
    if (items.length > 0) {
      groups.push({ categoryLabel: cat.label, scenarios: items });
    }
  }
  return groups;
}

function EditorialBenchmarkMatrix({
  suite,
  activeConn,
  matrixMetric,
  selectedScenarioId,
  onSelectScenario,
}: {
  readonly suite: NextRushSuiteData;
  readonly activeConn: number;
  readonly matrixMetric: MatrixMetric;
  readonly selectedScenarioId: string;
  readonly onSelectScenario: (id: string) => void;
}) {
  const columns = useMemo(
    () => orderColumnsForEditorialMatrix(suite.frameworks, suite.track),
    [suite.frameworks, suite.track],
  );
  const groupedScenarios = useMemo(() => groupSuiteScenarios(suite.scenarios), [suite.scenarios]);

  const primaryTargetId = columns[0]?.id ?? '';
  const connOverall = suite.overallByConnection[String(activeConn)] ?? suite.overall;

  const overallFrameworkWinnerRatio = useMemo(() => {
    const fwRatios = connOverall
      .filter((r) => {
        const fw = suite.frameworks.find((f) => f.id === r.id);
        return fw && fw.role !== 'baseline';
      })
      .map((r) => r.ratio);
    return fwRatios.length > 0 ? Math.max(...fwRatios) : 0;
  }, [connOverall, suite.frameworks]);

  const isFramedCol = (fw: BenchmarkFramework) => fw.id === primaryTargetId;
  const frameTone = frameworkTone(primaryTargetId);

  const frameBorderStyle = (
    fw: BenchmarkFramework,
    edge: 'header' | 'middle' | 'footer',
  ): React.CSSProperties => {
    if (!isFramedCol(fw)) return {};
    return {
      borderLeft: `1.5px solid ${frameTone.bar}`,
      borderRight: `1.5px solid ${frameTone.bar}`,
      ...(edge === 'header' ? { borderTop: `1.5px solid ${frameTone.bar}` } : {}),
      ...(edge === 'footer' ? { borderBottom: `1.5px solid ${frameTone.bar}` } : {}),
    };
  };

  const baselineStartIndex = columns.findIndex((c) => c.role === 'baseline');

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[740px] border-collapse text-left">
        <thead>
          <tr className="border-b border-[var(--ds-line)]">
            <th
              className="w-[108px] px-4 py-3.5 text-xs font-semibold text-[var(--ds-fg-muted)]"
              style={{ textTransform: 'none', letterSpacing: 'normal' }}
            >
              Category
            </th>
            <th
              className="min-w-[205px] px-3 py-3.5 text-xs font-bold text-[var(--ds-fg)]"
              style={{ textTransform: 'none', letterSpacing: 'normal' }}
            >
              Benchmark
              <span className="ml-2 rounded border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--ds-fn-text)]">
                @ {activeConn}c
              </span>
            </th>
            {columns.map((fw, colIdx) => {
              const framed = isFramedCol(fw);
              const isBaselineDivider = colIdx === baselineStartIndex;
              return (
                <th
                  key={`${suite.id}:h:${fw.id}`}
                  className="px-3 py-3.5 text-center align-bottom"
                  style={{
                    textTransform: 'none',
                    letterSpacing: 'normal',
                    ...frameBorderStyle(fw, 'header'),
                    ...(isBaselineDivider && !framed
                      ? { borderLeft: '1px dashed var(--ds-line-strong)' }
                      : {}),
                  }}
                >
                  <div
                    className="whitespace-nowrap text-[13.5px] font-bold tracking-tight"
                    style={{
                      color: framed
                        ? frameTone.text
                        : isNextRushId(fw.id)
                          ? frameworkTone(fw.id).text
                          : fw.role === 'baseline'
                            ? 'var(--ds-fg-muted)'
                            : 'var(--ds-fg)',
                    }}
                  >
                    {fw.short}
                  </div>
                  <div className="mt-0.5 whitespace-nowrap font-mono text-[10px] font-medium text-[var(--ds-fg-subtle)]">
                    {fw.role === 'baseline'
                      ? 'Baseline'
                      : fw.version && fw.version !== 'not recorded'
                        ? fw.version.replace(' (workspace)', '').replace(/^@nestjs\/core@/, 'v').replace(/^hono@/, 'v').split(' + ')[0]
                        : fw.track === 'cls'
                          ? 'Class / DI'
                          : 'Functional'}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>

        <tbody>
          <tr className="border-b-2 border-[var(--ds-line)] bg-[var(--ds-page)]">
            <td className="px-4 py-3.5 text-xs font-semibold text-[var(--ds-fg-muted)]">
              Overall
            </td>
            <td className="px-3 py-3.5">
              <div className="text-[13.5px] font-bold text-[var(--ds-fg)]">Geometric Mean</div>
              <div className="mt-0.5 font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
                vs Raw @ {activeConn}c (like-for-like)
              </div>
            </td>
            {columns.map((fw, colIdx) => {
              const row = connOverall.find((r) => r.id === fw.id);
              const framed = isFramedCol(fw);
              const isBaselineDivider = colIdx === baselineStartIndex;
              const isFrameworkWinner =
                fw.role !== 'baseline' &&
                row !== undefined &&
                Math.abs(row.ratio - overallFrameworkWinnerRatio) < 0.0005;
              const winBg = isFrameworkWinner
                ? framed
                  ? frameTone.wash
                  : isNextRushId(fw.id)
                    ? frameworkTone(fw.id).wash
                    : 'color-mix(in srgb, var(--ds-fg) 8%, transparent)'
                : 'transparent';

              return (
                <td
                  key={`${suite.id}:ov:${fw.id}`}
                  className="px-3 py-3.5 text-center align-middle"
                  style={{
                    backgroundColor: winBg,
                    ...frameBorderStyle(fw, 'middle'),
                    ...(isBaselineDivider && !framed
                      ? { borderLeft: '1px dashed var(--ds-line-strong)' }
                      : {}),
                  }}
                >
                  <div
                    className="whitespace-nowrap font-mono text-[15px] tabular-nums"
                    style={{
                      fontWeight: isFrameworkWinner || framed ? 700 : 500,
                      color:
                        isFrameworkWinner && framed
                          ? frameTone.text
                          : isFrameworkWinner && isNextRushId(fw.id)
                            ? frameworkTone(fw.id).text
                            : fw.role === 'baseline'
                              ? 'var(--ds-fg-muted)'
                              : 'var(--ds-fg)',
                    }}
                  >
                    {row ? `${(row.ratio * 100).toFixed(1)}%` : '—'}
                  </div>
                  {row ? (
                    <div className="mt-0.5 whitespace-nowrap font-mono text-[10px] tabular-nums text-[var(--ds-fg-subtle)]">
                      {row.ratio.toFixed(3)}×
                    </div>
                  ) : null}
                </td>
              );
            })}
          </tr>

          {groupedScenarios.map((group, groupIdx) => {
            const isLastGroup = groupIdx === groupedScenarios.length - 1;
            return group.scenarios.map((sc, itemIdx) => {
              const isFirstInGroup = itemIdx === 0;
              const isLastRow = isLastGroup && itemIdx === group.scenarios.length - 1;
              const isSelected = sc.id === selectedScenarioId;
              const rowCells = suite.cells[sc.id]?.[String(activeConn)] ?? [];
              const byFw = Object.fromEntries(rowCells.map((c) => [c.id, c]));

              const fwMeasurements = rowCells.filter((c) => {
                const meta = suite.frameworks.find((f) => f.id === c.id);
                return meta && meta.role !== 'baseline';
              });

              const bestVal =
                fwMeasurements.length > 0
                  ? matrixMetric === 'p99'
                    ? Math.min(...fwMeasurements.map((c) => c.p99Ms))
                    : matrixMetric === 'ratio'
                      ? Math.max(...fwMeasurements.map((c) => c.ratio))
                      : Math.max(...fwMeasurements.map((c) => c.rps))
                  : 0;

              return (
                <tr
                  key={sc.id}
                  onClick={() => onSelectScenario(sc.id)}
                  className="group cursor-pointer border-b border-[var(--ds-line-subtle)] transition-colors hover:bg-[var(--ds-elevated)]"
                  style={{
                    borderTop:
                      isFirstInGroup && groupIdx > 0 ? '1px solid var(--ds-line)' : undefined,
                    background: isSelected
                      ? 'color-mix(in srgb, var(--ds-fn) 6%, var(--ds-card))'
                      : undefined,
                  }}
                >
                  <td className="px-4 py-3 align-middle text-xs font-semibold text-[var(--ds-fg-muted)]">
                    {isFirstInGroup ? (
                      <span className="whitespace-nowrap">{group.categoryLabel}</span>
                    ) : null}
                  </td>

                  <td className="px-3 py-3 align-middle">
                    <div className="flex items-start gap-2">
                      <span
                        className="mt-1 h-4 w-0.5 shrink-0 rounded-full transition-opacity"
                        style={{
                          background: 'var(--ds-fn)',
                          opacity: isSelected ? 1 : 0,
                        }}
                        aria-hidden
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="whitespace-nowrap text-[13.5px] font-semibold leading-snug"
                            style={{ color: isSelected ? 'var(--ds-fn-text)' : 'var(--ds-fg)' }}
                          >
                            {sc.name}
                          </span>
                          {isSelected ? (
                            <span className="rounded bg-[var(--ds-fn-wash)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[var(--ds-fn-text)]">
                              inspecting
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
                          {sc.fairness === 'idiomatic'
                            ? 'idiomatic workload'
                            : `${sc.method} ${sc.path.length > 28 ? `${sc.path.slice(0, 26)}…` : sc.path}`}
                        </div>
                      </div>
                    </div>
                  </td>

                  {columns.map((fw, colIdx) => {
                    const cell = byFw[fw.id];
                    const framed = isFramedCol(fw);
                    const isBaselineDivider = colIdx === baselineStartIndex;

                    const isWinner =
                      fw.role !== 'baseline' &&
                      cell !== undefined &&
                      (matrixMetric === 'p99'
                        ? cell.p99Ms <= bestVal * 1.005
                        : matrixMetric === 'ratio'
                          ? cell.ratio >= bestVal - 0.0005
                          : cell.rps >= bestVal * 0.998);

                    const cellBg = isWinner
                      ? framed
                        ? frameTone.wash
                        : isNextRushId(fw.id)
                          ? frameworkTone(fw.id).wash
                          : 'color-mix(in srgb, var(--ds-fg) 8%, transparent)'
                      : 'transparent';

                    const primaryText = !cell
                      ? '—'
                      : matrixMetric === 'p99'
                        ? cell.p99
                        : matrixMetric === 'ratio'
                          ? `${(cell.ratio * 100).toFixed(1)}%`
                          : fmtRps(cell.rps);

                    const secondaryText = !cell
                      ? ''
                      : matrixMetric === 'p99'
                        ? `p50 ${cell.p50}`
                        : matrixMetric === 'ratio'
                          ? `${fmtCompactRps(cell.rps)}/s`
                          : `p99 ${cell.p99}`;

                    return (
                      <td
                        key={`${suite.id}:${sc.id}:${fw.id}`}
                        className="px-3 py-3 text-center align-middle"
                        style={{
                          backgroundColor: cellBg,
                          ...frameBorderStyle(fw, isLastRow ? 'footer' : 'middle'),
                          ...(isBaselineDivider && !framed
                            ? { borderLeft: '1px dashed var(--ds-line-strong)' }
                            : {}),
                        }}
                      >
                        <div
                          className="whitespace-nowrap font-mono text-[14.5px] leading-tight tabular-nums"
                          style={{
                            fontWeight: isWinner ? 700 : 400,
                            color:
                              isWinner && framed
                                ? frameTone.text
                                : isWinner && isNextRushId(fw.id)
                                  ? frameworkTone(fw.id).text
                                  : fw.role === 'baseline'
                                    ? 'var(--ds-fg-muted)'
                                    : isWinner
                                      ? 'var(--ds-fg)'
                                      : 'var(--ds-fg-secondary)',
                          }}
                        >
                          {primaryText}
                        </div>
                        {secondaryText ? (
                          <div className="mt-0.5 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-[var(--ds-fg-subtle)]">
                            {secondaryText}
                          </div>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
}

function ScenarioRankedBars({
  rows,
  fwNameMap,
}: {
  readonly rows: readonly CellMeasurement[];
  readonly fwNameMap: Readonly<Record<string, string>>;
}) {
  const maxRps = Math.max(...rows.map((r) => r.rps), 1);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
      <div className="hidden grid-cols-[175px_1fr_290px] items-center border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-2 font-mono text-[10.5px] font-semibold text-[var(--ds-fg-subtle)] sm:grid">
        <span>Framework</span>
        <div className="flex justify-between pr-2">
          <span>0%</span>
          <span>50%</span>
          <span>100% of leader</span>
        </div>
        <span className="text-right">Throughput · % Raw · CV · p99</span>
      </div>

      <div className="divide-y divide-[var(--ds-line-subtle)]">
        {rows.map((row) => {
          const tone = frameworkTone(row.id);
          const highlight = isNextRushId(row.id);
          const widthPct = Math.max(2, (row.rps / maxRps) * 100);
          const pctOfRaw = Math.round(row.ratio * 1000) / 10;

          return (
            <div
              key={row.id}
              className="grid grid-cols-1 items-center gap-2.5 px-4 py-3 sm:grid-cols-[175px_1fr_290px]"
              style={{ background: highlight ? tone.wash : 'transparent' }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex h-5 w-6 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold"
                  style={{
                    background: highlight ? 'var(--ds-card)' : 'var(--ds-code)',
                    color: highlight ? tone.text : 'var(--ds-fg-muted)',
                  }}
                >
                  #{row.rank}
                </span>
                <span
                  className="truncate text-[13.5px] font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  {fwNameMap[row.id] ?? row.id}
                </span>
                {row.tiedWithNext ? (
                  <span
                    title="Statistically tied with the next framework within run variance"
                    className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1 font-mono text-[9.5px] font-semibold text-[var(--ds-fg-subtle)]"
                  >
                    ≈tie
                  </span>
                ) : null}
              </div>

              <div className="relative h-6 overflow-hidden rounded-md bg-[var(--ds-code)]">
                <div
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[var(--ds-line-subtle)]"
                  aria-hidden
                />
                <div
                  className="h-full rounded-md transition-all duration-300"
                  style={{
                    width: `${widthPct}%`,
                    background: tone.bar,
                    opacity: highlight ? 0.94 : 0.72,
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 whitespace-nowrap font-mono text-xs tabular-nums">
                <span
                  className="text-[13px] font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  {fmtRps(row.rps)}
                  <span className="ml-0.5 text-[10.5px] font-normal text-[var(--ds-fg-subtle)]">
                    /s
                  </span>
                </span>
                <span className="font-semibold text-[var(--ds-fg-secondary)]">{pctOfRaw}%</span>
                <span className="text-[11px] text-[var(--ds-fg-subtle)]">
                  ±{row.cv.toFixed(1)}%
                </span>
                <span className="rounded bg-[var(--ds-card)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ds-fg-muted)]">
                  p99 {row.p99}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DumbbellLatencyChart({
  rows,
  fwNameMap,
}: {
  readonly rows: readonly CellMeasurement[];
  readonly fwNameMap: Readonly<Record<string, string>>;
}) {
  const sorted = useMemo(() => [...rows].sort((a, b) => a.p99Ms - b.p99Ms), [rows]);
  const maxP99 = Math.max(...sorted.map((r) => r.p99Ms), 0.1);
  const ticks = [0, maxP99 * 0.25, maxP99 * 0.5, maxP99 * 0.75, maxP99];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ds-fg-muted)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ds-fg-secondary)]">
            <span
              className="inline-block size-2.5 rounded-full border-2 bg-[var(--ds-card)]"
              style={{ borderColor: 'var(--ds-fn)' }}
              aria-hidden
            />
            Median (p50)
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ds-fg-secondary)]">
            <span
              className="inline-block size-2.5 rounded-full"
              style={{ background: 'var(--ds-fn)' }}
              aria-hidden
            />
            Tail (p99)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-1 w-4 rounded-full"
              style={{ background: 'var(--ds-line-strong)' }}
              aria-hidden
            />
            Jitter spread
          </span>
        </div>
        <span className="font-mono text-[11px]">Lower is better · sorted by p99</span>
      </div>

      <div className="divide-y divide-[var(--ds-line-subtle)] overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
        {sorted.map((row) => {
          const tone = frameworkTone(row.id);
          const leftPct = Math.min(100, (row.p50Ms / maxP99) * 100);
          const rightPct = Math.min(100, (row.p99Ms / maxP99) * 100);
          const spanPct = Math.max(0.8, rightPct - leftPct);
          const highlight = isNextRushId(row.id);

          return (
            <div
              key={row.id}
              className="grid grid-cols-1 items-center gap-2 px-4 py-3 sm:grid-cols-[160px_1fr_224px]"
              style={{ background: highlight ? tone.wash : 'transparent' }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: tone.bar }}
                  aria-hidden
                />
                <span
                  className="truncate text-[13.5px] font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  {fwNameMap[row.id] ?? row.id}
                </span>
              </div>

              <div className="relative h-6">
                <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--ds-line)]" />
                <div
                  className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full transition-all duration-300"
                  style={{
                    left: `${leftPct}%`,
                    width: `${spanPct}%`,
                    background: `color-mix(in srgb, ${tone.bar} 35%, transparent)`,
                    border: `1px solid ${tone.border}`,
                  }}
                />
                <span
                  title={`p50: ${row.p50}`}
                  className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-[var(--ds-card)] transition-all duration-300"
                  style={{ left: `${leftPct}%`, borderColor: tone.bar }}
                />
                <span
                  title={`p99: ${row.p99}`}
                  className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-300"
                  style={{ left: `${rightPct}%`, background: tone.bar }}
                />
              </div>

              <div className="flex items-center justify-end gap-2 whitespace-nowrap font-mono text-xs tabular-nums">
                <span className="text-[var(--ds-fg-muted)]">p50 {row.p50}</span>
                <span className="text-[var(--ds-line-strong)]">·</span>
                <span
                  className="font-bold"
                  style={{ color: highlight ? tone.text : 'var(--ds-fg)' }}
                >
                  p99 {row.p99}
                </span>
              </div>
            </div>
          );
        })}

        <div className="hidden grid-cols-[160px_1fr_224px] items-center bg-[var(--ds-page)] px-4 py-2 font-mono text-[10.5px] font-semibold text-[var(--ds-fg-subtle)] sm:grid">
          <span>Latency Scale (ms)</span>
          <div className="flex justify-between">
            {ticks.map((t, idx) => (
              <span key={idx}>{fmtMs(t)}</span>
            ))}
          </div>
          <span className="text-right">Exact p50 · p99</span>
        </div>
      </div>
    </div>
  );
}

function ScenarioProfileRadar({
  suite,
  activeConn,
  selectedScenarioId,
  onSelectScenario,
}: {
  readonly suite: NextRushSuiteData;
  readonly activeConn: number;
  readonly selectedScenarioId: string;
  readonly onSelectScenario: (id: string) => void;
}) {
  const [focusedFw, setFocusedFw] = useState<string | null>(null);

  const axes = useMemo(
    () =>
      suite.scenarios.filter(
        (s) =>
          s.fairness === 'like-for-like' &&
          (suite.cells[s.id]?.[String(activeConn)]?.length ?? 0) > 0,
      ),
    [suite.scenarios, suite.cells, activeConn],
  );

  const bestByScenario = useMemo(() => {
    const map = new Map<string, number>();
    for (const sc of axes) {
      const rows = suite.cells[sc.id]?.[String(activeConn)] ?? [];
      map.set(sc.id, Math.max(...rows.map((r) => r.rps), 1));
    }
    return map;
  }, [axes, suite.cells, activeConn]);

  const orderedFws = useMemo(
    () =>
      [...suite.frameworks].sort((a, b) => {
        const aHero = isNextRushId(a.id) ? 1 : 0;
        const bHero = isNextRushId(b.id) ? 1 : 0;
        return aHero - bHero;
      }),
    [suite.frameworks],
  );

  const connOverall = suite.overallByConnection[String(activeConn)] ?? suite.overall;

  const width = 560;
  const height = 430;
  const cx = 280;
  const cy = 216;
  const radius = 152;
  const n = Math.max(3, axes.length);

  const angleFor = (i: number) => -Math.PI / 2 + (i / n) * Math.PI * 2;
  const ptFor = (i: number, pct: number) => {
    const r = (pct / 100) * radius;
    const a = angleFor(i);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  };

  return (
    <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.2fr_1fr]">
      <div className="overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="mx-auto h-auto w-full max-w-[540px]"
          role="img"
          aria-label={`${suite.label} scenario profile radar at ${activeConn} connections`}
        >
          {[25, 50, 75, 100].map((ring) => {
            const pts = axes
              .map((_, i) => {
                const p = ptFor(i, ring);
                return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
              })
              .join(' ');
            return (
              <g key={ring}>
                <polygon
                  points={pts}
                  fill="none"
                  stroke={ring === 100 ? 'var(--ds-line-strong)' : 'var(--ds-line-subtle)'}
                  strokeDasharray={ring === 100 ? undefined : '3 3'}
                />
                <text
                  x={cx + 5}
                  y={cy - (ring / 100) * radius + 11}
                  fontSize="9.5"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-subtle)"
                >
                  {ring}%
                </text>
              </g>
            );
          })}

          {axes.map((sc, i) => {
            const outer = ptFor(i, 100);
            const lbl = ptFor(i, 120);
            const a = angleFor(i);
            const cos = Math.cos(a);
            const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
            const isSelected = sc.id === selectedScenarioId;
            return (
              <g
                key={sc.id}
                onClick={() => onSelectScenario(sc.id)}
                style={{ cursor: 'pointer' }}
              >
                <line
                  x1={cx}
                  y1={cy}
                  x2={outer.x}
                  y2={outer.y}
                  stroke={isSelected ? 'var(--ds-fn-border)' : 'var(--ds-line-subtle)'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
                <text
                  x={lbl.x}
                  y={lbl.y + 4}
                  textAnchor={anchor}
                  fontSize="11"
                  fontWeight={isSelected ? '700' : '600'}
                  fill={isSelected ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)'}
                >
                  {sc.name}
                </text>
              </g>
            );
          })}

          {orderedFws.map((fw) => {
            const tone = frameworkTone(fw.id);
            const isHero = isNextRushId(fw.id);
            const isRaw = fw.role === 'baseline';
            const isDimmed = focusedFw !== null && focusedFw !== fw.id;
            const coords = axes.map((sc, i) => {
              const cell = (suite.cells[sc.id]?.[String(activeConn)] ?? []).find(
                (r) => r.id === fw.id,
              );
              const best = bestByScenario.get(sc.id) ?? 1;
              const pct = cell ? Math.min(100, (cell.rps / best) * 100) : 0;
              return { sc, pct, cell, ...ptFor(i, pct) };
            });
            const poly = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

            return (
              <g
                key={fw.id}
                style={{ opacity: isDimmed ? 0.14 : 1, transition: 'opacity 180ms' }}
              >
                <polygon
                  points={poly}
                  fill={tone.bar}
                  fillOpacity={focusedFw === fw.id ? 0.24 : isHero ? 0.17 : isRaw ? 0.03 : 0.06}
                  stroke={tone.bar}
                  strokeWidth={focusedFw === fw.id || isHero ? 2.5 : 1.5}
                  strokeDasharray={isRaw ? '5 4' : undefined}
                />
                {coords.map((p) => (
                  <circle
                    key={p.sc.id}
                    cx={p.x}
                    cy={p.y}
                    r={focusedFw === fw.id || isHero ? 3.8 : 2.6}
                    fill="var(--ds-card)"
                    stroke={tone.bar}
                    strokeWidth={1.8}
                  >
                    <title>{`${fw.short} · ${p.sc.name}: ${p.pct.toFixed(1)}% of best (${p.cell ? fmtRps(p.cell.rps) : 'n/a'} req/s)`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="space-y-3">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
            Frameworks @ {activeConn}c (% of Raw Geomean)
          </h4>
          <p className="mt-0.5 text-xs text-[var(--ds-fg-subtle)]">
            Click a framework to isolate its shape on the radar, or click any spoke label to
            inspect that workload below.
          </p>
        </div>

        <div className="space-y-2">
          {suite.frameworks.map((fw) => {
            const tone = frameworkTone(fw.id);
            const isHero = isNextRushId(fw.id);
            const active = focusedFw === fw.id;
            const ov = connOverall.find((r) => r.id === fw.id);
            const pctVals = axes.map((sc) => {
              const cell = (suite.cells[sc.id]?.[String(activeConn)] ?? []).find(
                (r) => r.id === fw.id,
              );
              const best = bestByScenario.get(sc.id) ?? 1;
              return cell ? (cell.rps / best) * 100 : 0;
            });
            const minPct = pctVals.length > 0 ? Math.min(...pctVals) : 0;
            const maxPct = pctVals.length > 0 ? Math.max(...pctVals) : 0;

            return (
              <button
                key={fw.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFocusedFw(active ? null : fw.id)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
                style={{
                  background: active || isHero ? tone.wash : 'var(--ds-elevated)',
                  borderColor: active ? tone.bar : isHero ? tone.border : 'var(--ds-line-subtle)',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{ background: tone.bar }}
                    aria-hidden
                  />
                  <div>
                    <div
                      className="text-[13px] font-bold"
                      style={{ color: isHero || active ? tone.text : 'var(--ds-fg)' }}
                    >
                      {fw.short}
                    </div>
                    <div className="font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
                      Range across {axes.length} workloads: {minPct.toFixed(0)}%–{maxPct.toFixed(0)}%
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div
                    className="text-sm font-bold"
                    style={{ color: isHero || active ? tone.text : 'var(--ds-fg)' }}
                  >
                    {ov ? `${(ov.ratio * 100).toFixed(1)}%` : '—'}
                  </div>
                  <div className="text-[10px] text-[var(--ds-fg-subtle)]">
                    {ov ? `${ov.ratio.toFixed(3)}× raw` : ''}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function DualScalingLineCharts({
  suite,
  scenarioId,
  focusedFw,
  onToggleFocus,
}: {
  readonly suite: NextRushSuiteData;
  readonly scenarioId: string;
  readonly focusedFw: string | null;
  readonly onToggleFocus: (id: string) => void;
}) {
  const conns = suite.connections;
  const isOverall = scenarioId === '__overall__';

  const buildSeries = (metric: 'rps' | 'p99') =>
    suite.frameworks.map((fw) => {
      const points = conns.map((c) => {
        if (isOverall && metric === 'rps') {
          const ov = (suite.overallByConnection[String(c)] ?? []).find((r) => r.id === fw.id);
          const pct = ov ? ov.ratio * 100 : 0;
          return { conn: c, value: pct, label: `${pct.toFixed(1)}%` };
        }
        if (isOverall && metric === 'p99') {
          const l4l = suite.scenarios.filter((s) => s.fairness === 'like-for-like');
          const vals = l4l
            .map((sc) => (suite.cells[sc.id]?.[String(c)] ?? []).find((r) => r.id === fw.id)?.p99Ms)
            .filter((v): v is number => v !== undefined);
          const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
          return { conn: c, value: avg, label: fmtMs(avg) };
        }
        const match = (suite.cells[scenarioId]?.[String(c)] ?? []).find((r) => r.id === fw.id);
        return {
          conn: c,
          value: match ? (metric === 'rps' ? match.rps : match.p99Ms) : 0,
          label: match ? (metric === 'rps' ? fmtCompactRps(match.rps) : match.p99) : 'n/a',
        };
      });
      return { fw, points };
    });

  const rpsSeries = useMemo(() => buildSeries('rps'), [suite, scenarioId, conns, isOverall]);
  const p99Series = useMemo(() => buildSeries('p99'), [suite, scenarioId, conns, isOverall]);

  const renderPanel = (
    series: ReturnType<typeof buildSeries>,
    metric: 'rps' | 'p99',
    title: string,
    hint: string,
  ) => {
    const allVals = series.flatMap((s) => s.points.map((p) => p.value)).filter((v) => v > 0);
    const maxVal = Math.max(...allVals, 1);
    const minVal = allVals.length > 0 ? Math.min(...allVals) : 0;
    const spread = maxVal - minVal;
    const useTightFloor = metric === 'rps' && minVal > 0 && spread < maxVal * 0.55;
    const yMin = useTightFloor ? Math.max(0, minVal - spread * 0.35) : 0;
    const yMax = metric === 'rps' ? maxVal + Math.max(spread * 0.22, maxVal * 0.05) : maxVal * 1.18;
    const ySpan = Math.max(yMax - yMin, 1e-6);

    const width = 595;
    const height = 290;
    const padL = 58;
    const padR = 166;
    const padT = 24;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const xFor = (idx: number) =>
      conns.length <= 1 ? padL + plotW / 2 : padL + (idx / (conns.length - 1)) * plotW;
    const yFor = (val: number) => padT + plotH - ((val - yMin) / ySpan) * plotH;
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => yMin + ySpan * f);

    const endLabels = series
      .map(({ fw, points }) => {
        const last = points[points.length - 1];
        const rawY = yFor(last?.value ?? yMin);
        return { fw, last, rawY, y: rawY };
      })
      .sort((a, b) => a.rawY - b.rawY);

    const minLabelGap = 18;
    for (let i = 1; i < endLabels.length; i++) {
      if (endLabels[i].y - endLabels[i - 1].y < minLabelGap) {
        endLabels[i].y = endLabels[i - 1].y + minLabelGap;
      }
    }
    const maxAllowedY = height - padB + 4;
    if (endLabels.length > 0 && endLabels[endLabels.length - 1].y > maxAllowedY) {
      endLabels[endLabels.length - 1].y = maxAllowedY;
      for (let i = endLabels.length - 2; i >= 0; i--) {
        if (endLabels[i + 1].y - endLabels[i].y < minLabelGap) {
          endLabels[i].y = endLabels[i + 1].y - minLabelGap;
        }
      }
    }

    const lastX = xFor(conns.length - 1);

    return (
      <div className="rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold tracking-tight text-[var(--ds-fg)]">{title}</h4>
          <span className="font-mono text-[10.5px] font-medium text-[var(--ds-fg-muted)]">
            {hint}
            {useTightFloor ? ' · zoomed scale' : ''}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full"
          role="img"
          aria-label={`${suite.label} ${title}`}
        >
          {yTicks.map((val, i) => {
            const y = yFor(val);
            const label =
              isOverall && metric === 'rps'
                ? `${val.toFixed(0)}%`
                : metric === 'rps'
                  ? fmtCompactRps(val)
                  : fmtMs(val);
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
                  {label}
                </text>
              </g>
            );
          })}

          {conns.map((c, idx) => (
            <g key={c}>
              <line
                x1={xFor(idx)}
                y1={padT}
                x2={xFor(idx)}
                y2={height - padB}
                stroke="var(--ds-line-subtle)"
              />
              <text
                x={xFor(idx)}
                y={height - 11}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="700"
                fontFamily="var(--ds-font-mono)"
                fill="var(--ds-fg-secondary)"
              >
                {c}c
              </text>
            </g>
          ))}

          {series.map(({ fw, points }) => {
            const tone = frameworkTone(fw.id);
            const isDimmed = focusedFw !== null && focusedFw !== fw.id;
            const isHero = isNextRushId(fw.id);
            const isRaw = fw.role === 'baseline';
            const pathD = points
              .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xFor(idx)} ${yFor(p.value)}`)
              .join(' ');

            return (
              <g key={fw.id} style={{ opacity: isDimmed ? 0.14 : 1, transition: 'opacity 180ms' }}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={tone.bar}
                  strokeWidth={isHero || focusedFw === fw.id ? 2.8 : 1.9}
                  strokeDasharray={isRaw ? '5 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {points.map((p, idx) => (
                  <g key={p.conn}>
                    <circle
                      cx={xFor(idx)}
                      cy={yFor(p.value)}
                      r={isHero || focusedFw === fw.id ? 4.8 : 3.5}
                      fill="var(--ds-card)"
                      stroke={tone.bar}
                      strokeWidth={2.2}
                    >
                      <title>{`${fw.short} @ ${p.conn}c: ${p.label}`}</title>
                    </circle>
                    {focusedFw === fw.id ? (
                      <text
                        x={xFor(idx)}
                        y={yFor(p.value) - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fontFamily="var(--ds-font-mono)"
                        fill={tone.text}
                      >
                        {p.label}
                      </text>
                    ) : null}
                  </g>
                ))}
              </g>
            );
          })}

          {endLabels.map(({ fw, last, rawY, y }) => {
            const tone = frameworkTone(fw.id);
            const isDimmed = focusedFw !== null && focusedFw !== fw.id;
            const isHero = isNextRushId(fw.id);
            return (
              <g
                key={`lbl:${fw.id}`}
                onClick={() => onToggleFocus(fw.id)}
                style={{
                  opacity: isDimmed ? 0.2 : 1,
                  transition: 'opacity 180ms',
                  cursor: 'pointer',
                }}
              >
                <line
                  x1={lastX + 6}
                  y1={rawY}
                  x2={lastX + 14}
                  y2={y}
                  stroke={tone.bar}
                  strokeOpacity={0.6}
                  strokeWidth={1}
                />
                <text
                  x={lastX + 18}
                  y={y + 3.5}
                  fontSize="10"
                  fontWeight={isHero || focusedFw === fw.id ? '700' : '600'}
                  fontFamily="var(--ds-font-mono)"
                  fill={isHero || focusedFw === fw.id ? tone.text : 'var(--ds-fg-secondary)'}
                >
                  {`${fw.short} ${last?.label ?? ''}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {renderPanel(
          rpsSeries,
          'rps',
          isOverall ? 'Overall Geomean (% of Raw)' : 'Throughput Scaling (req/s)',
          'Higher is better',
        )}
        {renderPanel(
          p99Series,
          'p99',
          isOverall ? 'Mean Tail Latency (p99 ms)' : 'Tail Latency Scaling (p99 ms)',
          'Lower is better',
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {rpsSeries.map(({ fw, points }) => {
            const tone = frameworkTone(fw.id);
            const active = focusedFw === fw.id;
            const last = points[points.length - 1];
            const lastP99 = p99Series
              .find((s) => s.fw.id === fw.id)
              ?.points[points.length - 1];
            return (
              <button
                key={fw.id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleFocus(fw.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
                style={{
                  background: active ? tone.wash : 'var(--ds-card)',
                  borderColor: active ? tone.border : 'var(--ds-line)',
                  color: active ? tone.text : 'var(--ds-fg-secondary)',
                }}
              >
                <span
                  className="size-2.5 rounded-full"
                  style={{ background: tone.bar }}
                  aria-hidden
                />
                <span>{fw.short}</span>
                {last ? (
                  <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    {last.label}
                    {lastP99 ? ` · ${lastP99.label}` : ''}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-[var(--ds-fg-subtle)]">
          Click any framework to isolate it across both graphs
        </span>
      </div>
    </div>
  );
}

function resolveSuiteKey(
  runtime: 'bun' | 'node',
  mode: 'release' | 'stress',
  track: 'fn' | 'cls',
): SuiteKey {
  if (mode === 'stress') return runtime === 'bun' ? 'bun-stress' : 'node-stress';
  if (runtime === 'bun') return track === 'fn' ? 'bun-fn' : 'bun-class';
  return track === 'fn' ? 'node-fn' : 'node-class';
}

function formatSuiteFooter(s: NextRushSuiteData): string {
  return `AWS c8i.2xlarge · Two-Machine oha 1.17.0 · ${s.runsPerCell}×${s.durationSec}s (${s.order}) · Run ${s.runId}`;
}

export function NextRushSuiteExplorer() {
  const [matrixRuntime, setMatrixRuntime] = useState<'bun' | 'node'>('bun');
  const [matrixMode, setMatrixMode] = useState<'release' | 'stress'>('release');
  const [matrixTrack, setMatrixTrack] = useState<'fn' | 'cls'>('fn');
  const [matrixConnByMode, setMatrixConnByMode] = useState<{ release: number; stress: number }>({
    release: 256,
    stress: 1024,
  });
  const [matrixMetric, setMatrixMetric] = useState<MatrixMetric>('rps');

  const [radarRuntime, setRadarRuntime] = useState<'bun' | 'node'>('bun');
  const [radarConn, setRadarConn] = useState<number>(256);

  const [deepRuntime, setDeepRuntime] = useState<'bun' | 'node'>('bun');
  const [deepConn, setDeepConn] = useState<number>(256);
  const [deepScenarioId, setDeepScenarioId] = useState<string>('realistic-api');

  const [scalingRuntime, setScalingRuntime] = useState<'bun' | 'node'>('bun');
  const [scalingMode, setScalingMode] = useState<ScalingSuiteMode>('stress');
  const [scalingScenarioId, setScalingScenarioId] = useState<string>('__overall__');
  const [focusedScalingFw, setFocusedScalingFw] = useState<string | null>(null);

  const [matchupRuntime, setMatchupRuntime] = useState<'bun' | 'node'>('node');
  const [matchupId, setMatchupId] = useState<MatchupId>('node-vs-fastify');
  const [matchupConnMap, setMatchupConnMap] = useState<Partial<Record<MatchupId, number>>>({});

  const [fullscreen, setFullscreen] = useState<FullscreenTarget>(null);

  const matrixSuite =
    BENCHMARK_V5.nextrushSuites[resolveSuiteKey(matrixRuntime, matrixMode, matrixTrack)];
  const matrixConn = matrixSuite.connections.includes(matrixConnByMode[matrixMode])
    ? matrixConnByMode[matrixMode]
    : matrixSuite.primaryConnection;
  const matrixColumns = useMemo(
    () => orderColumnsForEditorialMatrix(matrixSuite.frameworks, matrixSuite.track),
    [matrixSuite.frameworks, matrixSuite.track],
  );
  const matrixGroupedScenarios = useMemo(
    () => groupSuiteScenarios(matrixSuite.scenarios),
    [matrixSuite.scenarios],
  );

  const radarMode: 'release' | 'stress' = radarConn >= 512 ? 'stress' : 'release';
  const radarSuite = BENCHMARK_V5.nextrushSuites[resolveSuiteKey(radarRuntime, radarMode, 'fn')];

  const deepMode: 'release' | 'stress' = deepConn >= 512 ? 'stress' : 'release';
  const deepSuite = BENCHMARK_V5.nextrushSuites[resolveSuiteKey(deepRuntime, deepMode, 'fn')];
  const activeScenario = useMemo(() => {
    const found = deepSuite.scenarios.find((s) => s.id === deepScenarioId);
    return found ?? deepSuite.scenarios[0];
  }, [deepSuite.scenarios, deepScenarioId]);

  const deepFwNameMap = useMemo(
    () => Object.fromEntries(deepSuite.frameworks.map((f) => [f.id, f.short])),
    [deepSuite.frameworks],
  );
  const deepRows = useMemo(
    () => deepSuite.cells[activeScenario.id]?.[String(deepConn)] ?? [],
    [deepSuite.cells, activeScenario.id, deepConn],
  );

  const scalingSuiteKey: SuiteKey =
    scalingMode === 'stress'
      ? scalingRuntime === 'bun'
        ? 'bun-stress'
        : 'node-stress'
      : scalingMode === 'release-cls'
        ? scalingRuntime === 'bun'
          ? 'bun-class'
          : 'node-class'
        : scalingRuntime === 'bun'
          ? 'bun-fn'
          : 'node-fn';
  const scalingSuite = BENCHMARK_V5.nextrushSuites[scalingSuiteKey];
  const effectiveScalingScenario =
    scalingScenarioId === '__overall__' ||
    scalingSuite.scenarios.some((s) => s.id === scalingScenarioId)
      ? scalingScenarioId
      : '__overall__';
  const scalingScenarioObj = scalingSuite.scenarios.find((s) => s.id === effectiveScalingScenario);

  const bunFnOverall = BENCHMARK_V5.nextrushSuites['bun-fn'].overall;
  const bunClsOverall = BENCHMARK_V5.nextrushSuites['bun-class'].overall;
  const bunStressOverall = BENCHMARK_V5.nextrushSuites['bun-stress'].overall;
  const nodeFnOverall = BENCHMARK_V5.nextrushSuites['node-fn'].overall;
  const nodeClsOverall = BENCHMARK_V5.nextrushSuites['node-class'].overall;
  const nodeStressOverall = BENCHMARK_V5.nextrushSuites['node-stress'].overall;

  const findRatio = (rows: readonly { id: string; ratio: number }[], id: string) =>
    rows.find((r) => r.id === id)?.ratio ?? 0;

  const scopedMatchups = useMemo(
    () => MATCHUPS.filter((m) => m.runtime === matchupRuntime),
    [matchupRuntime],
  );
  const activeMatchup =
    scopedMatchups.find((m) => m.id === matchupId) ?? scopedMatchups[0] ?? MATCHUPS[0];

  const matchupAvailableConns = activeMatchup.stressSuiteKey ? [64, 256, 512, 1024] : [64, 256];
  const requestedMatchupConn = matchupConnMap[activeMatchup.id] ?? activeMatchup.defaultConn;
  const activeMatchupConn = matchupAvailableConns.includes(requestedMatchupConn)
    ? requestedMatchupConn
    : activeMatchup.defaultConn;

  const matchupSuiteKey: SuiteKey =
    activeMatchupConn >= 512 && activeMatchup.stressSuiteKey
      ? activeMatchup.stressSuiteKey
      : activeMatchup.releaseSuiteKey;
  const matchupSuite = BENCHMARK_V5.nextrushSuites[matchupSuiteKey];

  const matchupLeftName =
    matchupSuite.frameworks.find((f) => f.id === activeMatchup.leftId)?.short ??
    activeMatchup.leftId;
  const matchupRightName =
    matchupSuite.frameworks.find((f) => f.id === activeMatchup.rightId)?.short ??
    activeMatchup.rightId;

  const matchupRows = useMemo(() => {
    const l4l = matchupSuite.scenarios.filter((s) => s.fairness === 'like-for-like');
    return l4l
      .map((sc) => {
        const list = matchupSuite.cells[sc.id]?.[String(activeMatchupConn)] ?? [];
        const left = list.find((r) => r.id === activeMatchup.leftId);
        const right = list.find((r) => r.id === activeMatchup.rightId);
        if (!left || !right || right.rps === 0) return null;
        const pctDiff = ((left.rps - right.rps) / right.rps) * 100;
        return { scenario: sc, left, right, pctDiff };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [matchupSuite, activeMatchup, activeMatchupConn]);

  const matchupConnOverall =
    matchupSuite.overallByConnection[String(activeMatchupConn)] ?? matchupSuite.overall;
  const matchupOverallLeft = findRatio(matchupConnOverall, activeMatchup.leftId);
  const matchupOverallRight = findRatio(matchupConnOverall, activeMatchup.rightId);
  const matchupMultiplier =
    matchupOverallRight > 0 ? matchupOverallLeft / matchupOverallRight : 1;

  const jumpTo = (r: 'bun' | 'node', m: 'release' | 'stress', t: 'fn' | 'cls' = 'fn') => {
    setMatrixRuntime(r);
    setMatrixMode(m);
    setMatrixTrack(t);
  };

  const matrixRuntimeLabel = matrixSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26';
  const radarRuntimeLabel = radarSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26';
  const deepRuntimeLabel = deepSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26';
  const metricLabel =
    matrixMetric === 'rps'
      ? 'Throughput (req/s)'
      : matrixMetric === 'p99'
        ? 'Tail Latency (p99)'
        : '% of Raw Baseline';

  const matrixFooter = formatSuiteFooter(matrixSuite);
  const radarFooter = formatSuiteFooter(radarSuite);
  const deepFooter = formatSuiteFooter(deepSuite);

  const buildMatrixExportSvg = () =>
    buildEditorialMatrixSvg({
      meta: {
        eyebrow: `NextRush v5 · ${matrixSuite.mode === 'stress' ? 'Stress Matrix' : 'Release Matrix'}`,
        title: `${matrixSuite.label} — ${metricLabel}`,
        badges: [
          matrixRuntimeLabel,
          `${matrixConn} Connections`,
          matrixSuite.mode === 'stress'
            ? 'Stress Suite'
            : matrixSuite.track === 'cls'
              ? 'Class / DI Track'
              : 'Functional Track',
          metricLabel,
        ],
        footerLeft: matrixFooter,
      },
      suite: matrixSuite,
      activeConn: matrixConn,
      matrixMetric,
      columns: matrixColumns,
      groupedScenarios: matrixGroupedScenarios,
    });

  const buildRadarExportSvg = () =>
    buildRadarProfileSvg({
      meta: {
        eyebrow: 'NextRush v5 · Workload Profile Radar',
        title: `${radarSuite.label} — Scenario Profile @ ${radarConn}c (% of Scenario Best)`,
        badges: [
          radarRuntimeLabel,
          `${radarConn} Connections`,
          radarSuite.label,
          'Polygon = Balance Across All Workloads',
        ],
        footerLeft: radarFooter,
      },
      suite: radarSuite,
      activeConn: radarConn,
    });

  const buildBarsExportSvg = () =>
    buildRankedBarsSvg({
      meta: {
        eyebrow: 'NextRush v5 · Scenario Throughput',
        title: `${activeScenario.name} (${activeScenario.method} ${activeScenario.path})`,
        badges: [
          deepRuntimeLabel,
          `${deepConn} Connections`,
          deepSuite.label,
          activeScenario.fairness,
        ],
        footerLeft: deepFooter,
      },
      rows: deepRows.map((row) => ({
        id: row.id,
        rank: row.rank,
        label: deepFwNameMap[row.id] ?? row.id,
        badge: row.tiedWithNext ? '≈tie' : undefined,
        value: row.rps,
        primaryText: `${fmtRps(row.rps)} req/s`,
        secondaryText: `${(row.ratio * 100).toFixed(1)}% of raw`,
        tertiaryText: `p99 ${row.p99} · ±${row.cv.toFixed(1)}% CV`,
      })),
      maxVal: Math.max(...deepRows.map((r) => r.rps), 1),
    });

  const buildDumbbellExportSvg = () =>
    buildDumbbellLatencySvg({
      meta: {
        eyebrow: 'NextRush v5 · Tail Latency Distribution (p50 vs p99)',
        title: `${activeScenario.name} — Median vs p99 Tail Latency`,
        badges: [
          deepRuntimeLabel,
          `${deepConn} Connections`,
          deepSuite.label,
          `${activeScenario.method} ${activeScenario.path}`,
        ],
        footerLeft: deepFooter,
      },
      rows: deepRows,
      fwNameMap: deepFwNameMap,
    });

  const buildScalingExportSvg = () =>
    buildDualScalingCurvesSvg({
      meta: {
        eyebrow: 'NextRush v5 · Concurrency Scaling Curves',
        title: `${scalingSuite.label} — ${scalingScenarioObj ? scalingScenarioObj.name : 'Overall Geometric Mean'}`,
        badges: [
          scalingSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26',
          scalingSuite.connections.map((c) => `${c}c`).join(' → '),
          scalingSuite.mode === 'stress' ? 'Stress Scaling' : 'Release Scaling',
          scalingScenarioObj
            ? `${scalingScenarioObj.method} ${scalingScenarioObj.path}`
            : 'Like-for-Like Geomean',
        ],
        footerLeft: formatSuiteFooter(scalingSuite),
      },
      suite: scalingSuite,
      scenarioId: effectiveScalingScenario,
    });

  const buildMatchupExportSvg = () =>
    buildMatchupSvg({
      meta: {
        eyebrow: 'NextRush v5 · Head-to-Head Comparison',
        title: `${matchupLeftName} vs ${matchupRightName} (${matchupMultiplier.toFixed(2)}× Overall)`,
        badges: [
          matchupSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26',
          `${activeMatchupConn} Connections`,
          matchupSuite.mode === 'stress' ? 'Stress Suite' : 'Release Suite',
          `${matchupRows.length} Like-for-Like Workloads`,
        ],
        footerLeft: formatSuiteFooter(matchupSuite),
      },
      leftId: activeMatchup.leftId,
      rightId: activeMatchup.rightId,
      leftName: matchupLeftName,
      rightName: matchupRightName,
      rows: matchupRows.map((r) => ({
        name: r.scenario.name,
        leftRps: r.left.rps,
        leftP99: r.left.p99,
        rightRps: r.right.rps,
        rightP99: r.right.p99,
        pctDiff: r.pctDiff,
      })),
    });

  return (
    <div className="not-prose space-y-8">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div
          className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5 shadow-[var(--ds-shadow-l2)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-bun)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-[var(--ds-bun-text)]">
                Bun Ecosystem
              </div>
              <div className="mt-0.5 text-sm font-medium text-[var(--ds-fg-secondary)]">
                Native Bun.serve() · Two-Machine oha
              </div>
            </div>
            <button
              type="button"
              onClick={() => jumpTo('bun', 'release', 'fn')}
              className="cursor-pointer rounded-md border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-3 py-1 text-xs font-bold text-[var(--ds-bun-text)] transition-opacity hover:opacity-85"
            >
              Inspect Bun
            </button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => jumpTo('bun', 'release', 'fn')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-fn-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Functional</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-fn-text)]">
                {(findRatio(bunFnOverall, 'nextrush-bun') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">of Raw Bun</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('bun', 'release', 'cls')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-cls-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Class / DI</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-cls-text)]">
                {(findRatio(bunClsOverall, 'nextrush-bun-class') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">of Raw Bun</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('bun', 'stress', 'fn')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-ok-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Stress 1024c</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-ok-text)]">
                {(findRatio(bunStressOverall, 'nextrush-bun') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">#1 framework</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('bun', 'release', 'fn')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-line-strong)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">vs Hono</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-fg)]">
                +
                {(
                  ((findRatio(bunFnOverall, 'nextrush-bun') -
                    findRatio(bunFnOverall, 'hono-bun')) /
                    findRatio(bunFnOverall, 'hono-bun')) *
                  100
                ).toFixed(1)}
                %
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">geomean lead</div>
            </button>
          </div>
        </div>

        <div
          className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5 shadow-[var(--ds-shadow-l2)]"
          style={{ borderTopWidth: '3px', borderTopColor: 'var(--ds-fn)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-[var(--ds-fn-text)]">
                Node.js Ecosystem
              </div>
              <div className="mt-0.5 text-sm font-medium text-[var(--ds-fg-secondary)]">
                Node v26 · Two-Machine oha
              </div>
            </div>
            <button
              type="button"
              onClick={() => jumpTo('node', 'release', 'fn')}
              className="cursor-pointer rounded-md border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-3 py-1 text-xs font-bold text-[var(--ds-fn-text)] transition-opacity hover:opacity-85"
            >
              Inspect Node
            </button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => jumpTo('node', 'release', 'fn')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-fn-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Functional</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-fn-text)]">
                {(findRatio(nodeFnOverall, 'nextrush-node') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">of Raw Node</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('node', 'release', 'cls')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-cls-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Class / DI</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-cls-text)]">
                {(findRatio(nodeClsOverall, 'nextrush-node-class') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">of Raw Node</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('node', 'release', 'cls')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-cls-border)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">vs NestJS 12</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-cls-text)]">
                {(
                  findRatio(nodeClsOverall, 'nextrush-node-class') /
                  findRatio(nodeClsOverall, 'nestjs-node')
                ).toFixed(2)}
                ×
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">Class speedup</div>
            </button>
            <button
              type="button"
              onClick={() => jumpTo('node', 'stress', 'fn')}
              className="cursor-pointer rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)] p-3 text-left transition-colors hover:border-[var(--ds-line-strong)]"
            >
              <div className="text-[11px] font-medium text-[var(--ds-fg-muted)]">Stress 1024c</div>
              <div className="mt-1 font-mono text-lg font-bold tracking-tight text-[var(--ds-fg)]">
                {(findRatio(nodeStressOverall, 'nextrush-node') * 100).toFixed(1)}%
              </div>
              <div className="text-[10px] text-[var(--ds-fg-subtle)]">10 L4L scenarios</div>
            </button>
          </div>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l3)]">
        <div className="space-y-3.5 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-fn-text)]">
                1 · Suite Comparison Matrix
              </div>
              <h3 className="mt-0.5 text-base font-bold tracking-tight text-[var(--ds-fg)]">
                {matrixSuite.label}{' '}
                <span className="font-mono text-sm font-bold text-[var(--ds-fn-text)]">
                  @ {matrixConn}c
                </span>
              </h3>
            </div>

            <VisualCardActions
              buildSvg={buildMatrixExportSvg}
              filenameBase={slugifyFilename([
                'nextrush-v5',
                matrixSuite.id,
                `${matrixConn}c`,
                matrixMetric,
                'matrix',
              ])}
              onOpenFullscreen={() => setFullscreen('matrix')}
            />
          </div>

          <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Runtime
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={matrixRuntime === 'bun'}
                  onClick={() => setMatrixRuntime('bun')}
                  accent="bun"
                >
                  Bun
                </SegmentedButton>
                <SegmentedButton
                  active={matrixRuntime === 'node'}
                  onClick={() => setMatrixRuntime('node')}
                >
                  Node.js
                </SegmentedButton>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Suite
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={matrixMode === 'release'}
                  onClick={() => setMatrixMode('release')}
                >
                  Release (64c / 256c)
                </SegmentedButton>
                <SegmentedButton
                  active={matrixMode === 'stress'}
                  onClick={() => setMatrixMode('stress')}
                >
                  Stress (256c / 512c / 1024c)
                </SegmentedButton>
              </div>
            </div>

            {matrixMode === 'release' ? (
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                  API Track
                </span>
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                  <SegmentedButton
                    active={matrixTrack === 'fn'}
                    onClick={() => setMatrixTrack('fn')}
                  >
                    Functional
                  </SegmentedButton>
                  <SegmentedButton
                    active={matrixTrack === 'cls'}
                    onClick={() => setMatrixTrack('cls')}
                    accent="cls"
                  >
                    Class / DI
                  </SegmentedButton>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg)]">
                Connections
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
                {matrixSuite.connections.map((c) => (
                  <SegmentedButton
                    key={c}
                    active={matrixConn === c}
                    onClick={() => setMatrixConnByMode((prev) => ({ ...prev, [matrixMode]: c }))}
                    mono
                  >
                    {c}c
                  </SegmentedButton>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ds-line-subtle)] pt-3">
            <span className="text-xs text-[var(--ds-fg-muted)]">
              Click any benchmark row to inspect that workload in Section 3 below.
            </span>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
              <SegmentedButton
                active={matrixMetric === 'rps'}
                onClick={() => setMatrixMetric('rps')}
              >
                Throughput (req/s)
              </SegmentedButton>
              <SegmentedButton
                active={matrixMetric === 'p99'}
                onClick={() => setMatrixMetric('p99')}
              >
                Tail Latency (p99)
              </SegmentedButton>
              <SegmentedButton
                active={matrixMetric === 'ratio'}
                onClick={() => setMatrixMetric('ratio')}
              >
                % of Raw
              </SegmentedButton>
            </div>
          </div>
        </div>

        <EditorialBenchmarkMatrix
          suite={matrixSuite}
          activeConn={matrixConn}
          matrixMetric={matrixMetric}
          selectedScenarioId={activeScenario.id}
          onSelectScenario={(id) => {
            setDeepRuntime(matrixRuntime);
            setDeepConn(matrixConn);
            setDeepScenarioId(id);
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-5 py-2.5 text-[11px] text-[var(--ds-fg-subtle)]">
          <span>{matrixFooter}</span>
          <span>Shaded cell = leading framework per row (raw baseline on right)</span>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l2)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-bun-text)]">
                2 · Workload Profile Radar
              </span>
              <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ds-fg-secondary)]">
                {radarSuite.runtime === 'bun' ? 'Bun' : 'Node.js'} ·{' '}
                {radarMode === 'stress' ? 'Stress' : 'Release'} · {radarConn}c
              </span>
            </div>
            <h3 className="mt-1 text-base font-bold tracking-tight text-[var(--ds-fg)]">
              All Like-for-Like Workloads at a Glance (% of Scenario Best)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
              Outer ring = fastest framework per workload (100%). Local controls below only update
              this radar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
              <SegmentedButton
                active={radarRuntime === 'bun'}
                onClick={() => setRadarRuntime('bun')}
                accent="bun"
              >
                Bun
              </SegmentedButton>
              <SegmentedButton
                active={radarRuntime === 'node'}
                onClick={() => setRadarRuntime('node')}
              >
                Node.js
              </SegmentedButton>
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
              {[64, 256, 512, 1024].map((c) => (
                <SegmentedButton
                  key={`rad:${c}`}
                  active={radarConn === c}
                  onClick={() => setRadarConn(c)}
                  mono
                >
                  {c}c
                </SegmentedButton>
              ))}
            </div>
            <VisualCardActions
              buildSvg={buildRadarExportSvg}
              filenameBase={slugifyFilename([
                'nextrush-v5',
                radarSuite.id,
                `${radarConn}c`,
                'radar',
              ])}
              onOpenFullscreen={() => setFullscreen('radar')}
              compact
            />
          </div>
        </div>

        <div className="p-5">
          <ScenarioProfileRadar
            suite={radarSuite}
            activeConn={radarConn}
            selectedScenarioId={activeScenario.id}
            onSelectScenario={(id) => {
              setDeepRuntime(radarRuntime);
              setDeepConn(radarConn);
              setDeepScenarioId(id);
            }}
          />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l2)]">
        <div className="space-y-3 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-fn-text)]">
                  3 · Scenario Deep-Dive
                </span>
                <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ds-fg-secondary)]">
                  {deepSuite.runtime === 'bun' ? 'Bun' : 'Node.js'} ·{' '}
                  {deepMode === 'stress' ? 'Stress' : 'Release'} · {deepConn}c
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--ds-fg-muted)]">
                {activeScenario.purpose}{' '}
                <code className="ml-1 rounded bg-[var(--ds-code)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ds-fg-secondary)]">
                  {activeScenario.method} {activeScenario.path}
                </code>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <WorkloadPicker
                scenarios={deepSuite.scenarios}
                value={activeScenario.id}
                onChange={setDeepScenarioId}
                showStepButtons
                label="Choose benchmark workload"
              />
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={deepRuntime === 'bun'}
                  onClick={() => setDeepRuntime('bun')}
                  accent="bun"
                >
                  Bun
                </SegmentedButton>
                <SegmentedButton
                  active={deepRuntime === 'node'}
                  onClick={() => setDeepRuntime('node')}
                >
                  Node.js
                </SegmentedButton>
              </div>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
                {[64, 256, 512, 1024].map((c) => (
                  <SegmentedButton
                    key={`deep:${c}`}
                    active={deepConn === c}
                    onClick={() => setDeepConn(c)}
                    mono
                  >
                    {c}c
                  </SegmentedButton>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-6 p-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-[var(--ds-fg)]">
                  Throughput Ranked Bars · {activeScenario.name} @ {deepConn}c
                </h4>
                <p className="text-xs text-[var(--ds-fg-muted)]">
                  Requests/sec, ratio against raw runtime, run-to-run variance (CV%), and tail p99.
                </p>
              </div>
              <VisualCardActions
                buildSvg={buildBarsExportSvg}
                filenameBase={slugifyFilename([
                  'nextrush-v5',
                  deepSuite.id,
                  activeScenario.id,
                  `${deepConn}c`,
                  'throughput',
                ])}
                onOpenFullscreen={() => setFullscreen('bars')}
                compact
              />
            </div>

            <ScenarioRankedBars rows={deepRows} fwNameMap={deepFwNameMap} />
          </div>

          <div className="space-y-3 border-t border-[var(--ds-line-subtle)] pt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-[var(--ds-fg)]">
                  Tail Latency Dumbbell Plot (p50 → p99) · {activeScenario.name} @ {deepConn}c
                </h4>
                <p className="text-xs text-[var(--ds-fg-muted)]">
                  Left open dot shows median latency (p50), right solid dot shows worst 1% tail
                  (p99); shorter bar means lower jitter.
                </p>
              </div>
              <VisualCardActions
                buildSvg={buildDumbbellExportSvg}
                filenameBase={slugifyFilename([
                  'nextrush-v5',
                  deepSuite.id,
                  activeScenario.id,
                  `${deepConn}c`,
                  'tail-latency-dumbbell',
                ])}
                onOpenFullscreen={() => setFullscreen('dumbbell')}
                compact
              />
            </div>

            <DumbbellLatencyChart rows={deepRows} fwNameMap={deepFwNameMap} />
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l2)]">
        <div className="space-y-3.5 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-ok-text)]">
                4 · Concurrency Scaling &amp; Stress Curves
              </div>
              <h3 className="mt-0.5 text-base font-bold tracking-tight text-[var(--ds-fg)]">
                {scalingSuite.label}:{' '}
                <span className="font-mono text-sm text-[var(--ds-fn-text)]">
                  {scalingSuite.connections.map((c) => `${c}c`).join(' → ')}
                </span>
              </h3>
              <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
                Track how throughput holds up and how p99 tail latency behaves as concurrent
                connections ramp up.
              </p>
            </div>

            <VisualCardActions
              buildSvg={buildScalingExportSvg}
              filenameBase={slugifyFilename([
                'nextrush-v5',
                scalingSuite.id,
                effectiveScalingScenario === '__overall__' ? 'overall' : effectiveScalingScenario,
                'scaling-curves',
              ])}
              onOpenFullscreen={() => setFullscreen('scaling')}
            />
          </div>

          <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Runtime
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={scalingRuntime === 'bun'}
                  onClick={() => {
                    setScalingRuntime('bun');
                    setFocusedScalingFw(null);
                  }}
                  accent="bun"
                >
                  Bun
                </SegmentedButton>
                <SegmentedButton
                  active={scalingRuntime === 'node'}
                  onClick={() => {
                    setScalingRuntime('node');
                    setFocusedScalingFw(null);
                  }}
                >
                  Node.js
                </SegmentedButton>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Scaling Profile
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={scalingMode === 'stress'}
                  onClick={() => {
                    setScalingMode('stress');
                    setFocusedScalingFw(null);
                  }}
                >
                  Stress (256c → 512c → 1024c)
                </SegmentedButton>
                <SegmentedButton
                  active={scalingMode === 'release-fn'}
                  onClick={() => {
                    setScalingMode('release-fn');
                    setFocusedScalingFw(null);
                  }}
                >
                  Release Fn (64c → 256c)
                </SegmentedButton>
                <SegmentedButton
                  active={scalingMode === 'release-cls'}
                  onClick={() => {
                    setScalingMode('release-cls');
                    setFocusedScalingFw(null);
                  }}
                  accent="cls"
                >
                  Release Class/DI (64c → 256c)
                </SegmentedButton>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Workload
              </span>
              <WorkloadPicker
                scenarios={scalingSuite.scenarios}
                value={effectiveScalingScenario}
                onChange={setScalingScenarioId}
                includeOverall
                label="Choose scaling workload"
              />
            </div>
          </div>
        </div>

        <div className="p-5">
          <DualScalingLineCharts
            suite={scalingSuite}
            scenarioId={effectiveScalingScenario}
            focusedFw={focusedScalingFw}
            onToggleFocus={(id) => setFocusedScalingFw((prev) => (prev === id ? null : id))}
          />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l2)]">
        <div className="space-y-3 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-cls-text)]">
                  5 · Head-to-Head Matchup Compare
                </span>
                <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--ds-fg-secondary)]">
                  {matchupSuite.runtime === 'bun' ? 'Bun (Bun.serve)' : 'Node.js v26'} ·{' '}
                  {matchupSuite.mode === 'stress' ? 'Stress' : 'Release'} · {activeMatchupConn}c
                </span>
              </div>
              <h3 className="mt-1 text-base font-bold tracking-tight text-[var(--ds-fg)]">
                {matchupLeftName} vs {matchupRightName}{' '}
                <span className="font-mono text-sm font-bold text-[var(--ds-fn-text)]">
                  @ {activeMatchupConn}c
                </span>
              </h3>
              <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">{activeMatchup.note}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-md border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--ds-fn-text)]">
                {matchupLeftName} is {matchupMultiplier.toFixed(2)}× of {matchupRightName}
              </div>
              <VisualCardActions
                buildSvg={buildMatchupExportSvg}
                filenameBase={slugifyFilename([
                  'nextrush-v5',
                  'matchup',
                  activeMatchup.id,
                  `${activeMatchupConn}c`,
                ])}
                onOpenFullscreen={() => setFullscreen('matchup')}
                compact
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
                <SegmentedButton
                  active={matchupRuntime === 'node'}
                  onClick={() => {
                    setMatchupRuntime('node');
                    setMatchupId('node-vs-fastify');
                  }}
                >
                  Node.js
                </SegmentedButton>
                <SegmentedButton
                  active={matchupRuntime === 'bun'}
                  onClick={() => {
                    setMatchupRuntime('bun');
                    setMatchupId('bun-vs-hono');
                  }}
                  accent="bun"
                >
                  Bun
                </SegmentedButton>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {scopedMatchups.map((preset) => {
                  const active = preset.id === activeMatchup.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMatchupId(preset.id)}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)] ${
                        active ? 'font-bold' : 'font-semibold hover:bg-[var(--ds-elevated)]'
                      }`}
                      style={{
                        background: active ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                        borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                        color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                      }}
                    >
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Connections:
              </span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-0.5">
                {[64, 256, 512, 1024].map((c) => {
                  const supported = matchupAvailableConns.includes(c);
                  if (!supported) {
                    return (
                      <button
                        key={c}
                        type="button"
                        disabled
                        title={`${activeMatchup.label} was measured in Release (64c / 256c) only`}
                        className="cursor-not-allowed rounded-md border border-transparent px-3 py-1.5 font-mono text-xs font-medium text-[var(--ds-fg-subtle)] opacity-40"
                      >
                        {c}c
                      </button>
                    );
                  }
                  return (
                    <SegmentedButton
                      key={c}
                      active={activeMatchupConn === c}
                      onClick={() =>
                        setMatchupConnMap((prev) => ({ ...prev, [activeMatchup.id]: c }))
                      }
                      mono
                    >
                      {c}c
                    </SegmentedButton>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="p-5">
          <div className="divide-y divide-[var(--ds-line-subtle)] overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
            {matchupRows.map(({ scenario, left, right, pctDiff }) => {
              const leftAhead = pctDiff >= 0;
              const maxPair = Math.max(left.rps, right.rps, 1);
              const leftTone = frameworkTone(activeMatchup.leftId);
              const rightTone = frameworkTone(activeMatchup.rightId);

              return (
                <div
                  key={scenario.id}
                  className="grid grid-cols-1 items-center gap-2.5 px-4 py-3 sm:grid-cols-[150px_1fr_92px]"
                >
                  <div>
                    <div className="text-[13px] font-bold text-[var(--ds-fg)]">{scenario.name}</div>
                    <div className="font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                      {scenario.method} {scenario.path.length > 20 ? `${scenario.path.slice(0, 18)}…` : scenario.path}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-28 truncate text-xs font-bold"
                        style={{ color: leftTone.text }}
                      >
                        {matchupLeftName}
                      </span>
                      <div className="h-3.5 flex-1 overflow-hidden rounded bg-[var(--ds-code)]">
                        <div
                          className="h-full rounded transition-all duration-300"
                          style={{
                            width: `${(left.rps / maxPair) * 100}%`,
                            background: leftTone.bar,
                          }}
                        />
                      </div>
                      <span className="w-36 text-right font-mono text-xs font-semibold tabular-nums text-[var(--ds-fg)]">
                        {fmtRps(left.rps)} · {left.p99}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="w-28 truncate text-xs font-medium text-[var(--ds-fg-muted)]">
                        {matchupRightName}
                      </span>
                      <div className="h-3.5 flex-1 overflow-hidden rounded bg-[var(--ds-code)]">
                        <div
                          className="h-full rounded transition-all duration-300"
                          style={{
                            width: `${(right.rps / maxPair) * 100}%`,
                            background: rightTone.bar,
                            opacity: 0.72,
                          }}
                        />
                      </div>
                      <span className="w-36 text-right font-mono text-xs tabular-nums text-[var(--ds-fg-muted)]">
                        {fmtRps(right.rps)} · {right.p99}
                      </span>
                    </div>
                  </div>

                  <div className="text-right font-mono text-xs font-bold tabular-nums">
                    <span
                      className="inline-block rounded-md border px-2 py-0.5"
                      style={{
                        background: leftAhead ? 'var(--ds-ok-wash)' : 'var(--ds-code)',
                        borderColor: leftAhead ? 'var(--ds-ok-border)' : 'var(--ds-line)',
                        color: leftAhead ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)',
                      }}
                    >
                      {leftAhead ? '+' : ''}
                      {pctDiff.toFixed(1)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <VisualFullscreenModal
        open={fullscreen === 'matrix'}
        title={`${matrixSuite.label} — ${metricLabel}`}
        subtitle={matrixFooter}
        badges={[matrixRuntimeLabel, `${matrixConn}c`, metricLabel]}
        onClose={() => setFullscreen(null)}
        buildSvg={buildMatrixExportSvg}
        filenameBase={slugifyFilename([
          'nextrush-v5',
          matrixSuite.id,
          `${matrixConn}c`,
          matrixMetric,
          'matrix',
        ])}
      >
        <EditorialBenchmarkMatrix
          suite={matrixSuite}
          activeConn={matrixConn}
          matrixMetric={matrixMetric}
          selectedScenarioId={activeScenario.id}
          onSelectScenario={setDeepScenarioId}
        />
      </VisualFullscreenModal>

      <VisualFullscreenModal
        open={fullscreen === 'radar'}
        title={`Workload Profile Radar — ${radarSuite.label}`}
        subtitle={radarFooter}
        badges={[radarRuntimeLabel, `${radarConn}c`, '% of Scenario Best']}
        onClose={() => setFullscreen(null)}
        buildSvg={buildRadarExportSvg}
        filenameBase={slugifyFilename(['nextrush-v5', radarSuite.id, `${radarConn}c`, 'radar'])}
      >
        <ScenarioProfileRadar
          suite={radarSuite}
          activeConn={radarConn}
          selectedScenarioId={activeScenario.id}
          onSelectScenario={setDeepScenarioId}
        />
      </VisualFullscreenModal>

      <VisualFullscreenModal
        open={fullscreen === 'bars'}
        title={`Throughput Ranked Bars — ${activeScenario.name}`}
        subtitle={`${activeScenario.method} ${activeScenario.path} · ${deepFooter}`}
        badges={[deepRuntimeLabel, `${deepConn}c`, deepSuite.label]}
        onClose={() => setFullscreen(null)}
        buildSvg={buildBarsExportSvg}
        filenameBase={slugifyFilename([
          'nextrush-v5',
          deepSuite.id,
          activeScenario.id,
          `${deepConn}c`,
          'throughput',
        ])}
      >
        <ScenarioRankedBars rows={deepRows} fwNameMap={deepFwNameMap} />
      </VisualFullscreenModal>

      <VisualFullscreenModal
        open={fullscreen === 'dumbbell'}
        title={`Tail Latency (p50 → p99) — ${activeScenario.name}`}
        subtitle={`${activeScenario.method} ${activeScenario.path} · ${deepFooter}`}
        badges={[deepRuntimeLabel, `${deepConn}c`, deepSuite.label]}
        onClose={() => setFullscreen(null)}
        buildSvg={buildDumbbellExportSvg}
        filenameBase={slugifyFilename([
          'nextrush-v5',
          deepSuite.id,
          activeScenario.id,
          `${deepConn}c`,
          'tail-latency-dumbbell',
        ])}
      >
        <DumbbellLatencyChart rows={deepRows} fwNameMap={deepFwNameMap} />
      </VisualFullscreenModal>

      <VisualFullscreenModal
        open={fullscreen === 'scaling'}
        title={`Concurrency Scaling Curves — ${scalingSuite.label}`}
        subtitle={
          scalingScenarioObj
            ? `${scalingScenarioObj.name} (${scalingScenarioObj.method} ${scalingScenarioObj.path})`
            : 'Overall Geometric Mean across all like-for-like scenarios'
        }
        badges={[
          scalingSuite.runtime === 'bun' ? 'Bun' : 'Node.js v26',
          scalingSuite.connections.map((c) => `${c}c`).join(' → '),
        ]}
        onClose={() => setFullscreen(null)}
        buildSvg={buildScalingExportSvg}
        filenameBase={slugifyFilename([
          'nextrush-v5',
          scalingSuite.id,
          effectiveScalingScenario === '__overall__' ? 'overall' : effectiveScalingScenario,
          'scaling-curves',
        ])}
      >
        <DualScalingLineCharts
          suite={scalingSuite}
          scenarioId={effectiveScalingScenario}
          focusedFw={focusedScalingFw}
          onToggleFocus={(id) => setFocusedScalingFw((prev) => (prev === id ? null : id))}
        />
      </VisualFullscreenModal>

      <VisualFullscreenModal
        open={fullscreen === 'matchup'}
        title={`${matchupLeftName} vs ${matchupRightName}`}
        subtitle={activeMatchup.note}
        badges={[
          matchupSuite.runtime === 'bun' ? 'Bun' : 'Node.js v26',
          `${activeMatchupConn}c`,
          `${matchupMultiplier.toFixed(2)}× overall`,
        ]}
        onClose={() => setFullscreen(null)}
        buildSvg={buildMatchupExportSvg}
        filenameBase={slugifyFilename([
          'nextrush-v5',
          'matchup',
          activeMatchup.id,
          `${activeMatchupConn}c`,
        ])}
      >
        <div className="divide-y divide-[var(--ds-line-subtle)] overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-elevated)]">
          {matchupRows.map(({ scenario, left, right, pctDiff }) => {
            const leftAhead = pctDiff >= 0;
            const maxPair = Math.max(left.rps, right.rps, 1);
            const leftTone = frameworkTone(activeMatchup.leftId);
            const rightTone = frameworkTone(activeMatchup.rightId);
            return (
              <div
                key={scenario.id}
                className="grid grid-cols-1 items-center gap-2.5 px-4 py-3 sm:grid-cols-[160px_1fr_92px]"
              >
                <div className="text-sm font-bold text-[var(--ds-fg)]">{scenario.name}</div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <span className="w-32 truncate text-xs font-bold" style={{ color: leftTone.text }}>
                      {matchupLeftName}
                    </span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-[var(--ds-code)]">
                      <div
                        className="h-full rounded"
                        style={{ width: `${(left.rps / maxPair) * 100}%`, background: leftTone.bar }}
                      />
                    </div>
                    <span className="w-36 text-right font-mono text-xs font-semibold tabular-nums text-[var(--ds-fg)]">
                      {fmtRps(left.rps)} · {left.p99}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="w-32 truncate text-xs text-[var(--ds-fg-muted)]">
                      {matchupRightName}
                    </span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-[var(--ds-code)]">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${(right.rps / maxPair) * 100}%`,
                          background: rightTone.bar,
                          opacity: 0.72,
                        }}
                      />
                    </div>
                    <span className="w-36 text-right font-mono text-xs tabular-nums text-[var(--ds-fg-muted)]">
                      {fmtRps(right.rps)} · {right.p99}
                    </span>
                  </div>
                </div>
                <div className="text-right font-mono text-xs font-bold tabular-nums">
                  <span
                    className="inline-block rounded-md border px-2 py-0.5"
                    style={{
                      background: leftAhead ? 'var(--ds-ok-wash)' : 'var(--ds-code)',
                      borderColor: leftAhead ? 'var(--ds-ok-border)' : 'var(--ds-line)',
                      color: leftAhead ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)',
                    }}
                  >
                    {leftAhead ? '+' : ''}
                    {pctDiff.toFixed(1)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </VisualFullscreenModal>
    </div>
  );
}
