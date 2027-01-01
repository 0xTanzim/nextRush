'use client';

import {
  EXPORT_FONT_MONO,
  EXPORT_FONT_SANS,
  escXml,
  getExportTheme,
  resolveFrameworkExportTone,
  wrapExportCardSvg,
  type ExportMeta,
} from './export-utils';
import {
  fmtCompactRps,
  fmtMs,
  fmtRps,
  isNextRushId,
  type BenchmarkFramework,
  type CellMeasurement,
  type NextRushSuiteData,
  type SaltyAomRow,
} from './types';

export interface RankedBarExportRow {
  readonly id: string;
  readonly rank: number;
  readonly label: string;
  readonly badge?: string;
  readonly value: number;
  readonly primaryText: string;
  readonly secondaryText?: string;
  readonly tertiaryText?: string;
}

export function buildRankedBarsSvg(params: {
  readonly meta: ExportMeta;
  readonly rows: readonly RankedBarExportRow[];
  readonly maxVal: number;
  readonly scaleLabels?: readonly string[];
  readonly lowerIsBetter?: boolean;
}): string {
  const theme = getExportTheme();
  const width = 1080;
  const padX = 36;
  const rowH = 44;
  const topPad = 24;
  const bottomPad = 22;
  const rowsCount = Math.max(1, params.rows.length);
  const bodyHeight = topPad + rowsCount * rowH + bottomPad;

  const labelW = 210;
  const rightW = 275;
  const barX = padX + labelW;
  const barW = width - padX * 2 - labelW - rightW - 20;

  const parts: string[] = [];

  parts.push(
    `<text x="${padX}" y="16" font-family="${EXPORT_FONT_MONO}" font-size="10.5" font-weight="600" fill="${theme.fgSubtle}">FRAMEWORK</text>`,
    `<text x="${barX}" y="16" font-family="${EXPORT_FONT_MONO}" font-size="10.5" font-weight="600" fill="${theme.fgSubtle}">${params.lowerIsBetter ? 'RELATIVE VALUE (LOWER IS BETTER)' : 'RELATIVE PERFORMANCE (HIGHER IS BETTER)'}</text>`,
    `<text x="${width - padX}" y="16" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="10.5" font-weight="600" fill="${theme.fgSubtle}">MEASURED RESULT</text>`,
  );

  for (const frac of [0.25, 0.5, 0.75, 1]) {
    const gx = barX + barW * frac;
    parts.push(
      `<line x1="${gx}" y1="${topPad}" x2="${gx}" y2="${topPad + rowsCount * rowH}" stroke="${theme.lineSubtle}" stroke-dasharray="3 3" stroke-width="1"/>`,
    );
  }

  params.rows.forEach((row, idx) => {
    const y = topPad + idx * rowH;
    const tone = resolveFrameworkExportTone(row.id, theme);
    const highlight = isNextRushId(row.id);
    const ratio = params.maxVal > 0 ? Math.max(0.02, Math.min(1, row.value / params.maxVal)) : 0;
    const fillW = Math.max(6, Math.round(barW * ratio));

    if (highlight) {
      parts.push(
        `<rect x="${padX - 10}" y="${y + 2}" width="${width - (padX - 10) * 2}" height="${rowH - 4}" rx="8" fill="${tone.wash}"/>`,
      );
    }
    if (idx > 0) {
      parts.push(
        `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
      );
    }

    parts.push(
      `<text x="${padX}" y="${y + 27}" font-family="${EXPORT_FONT_MONO}" font-size="12" font-weight="600" fill="${theme.fgSubtle}">#${row.rank}</text>`,
      `<text x="${padX + 34}" y="${y + 27}" font-family="${EXPORT_FONT_SANS}" font-size="13.5" font-weight="${highlight ? '700' : '600'}" fill="${highlight ? tone.text : theme.fg}">${escXml(row.label)}</text>`,
    );

    if (row.badge) {
      const bx = padX + 34 + row.label.length * 7.4 + 10;
      const bw = Math.max(36, row.badge.length * 6.5 + 12);
      if (bx + bw < barX - 8) {
        parts.push(
          `<rect x="${bx}" y="${y + 14}" width="${bw}" height="17" rx="4" fill="${theme.card}" stroke="${theme.line}" stroke-width="1"/>`,
          `<text x="${bx + bw / 2}" y="${y + 25.5}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="9.5" font-weight="600" fill="${theme.fgMuted}">${escXml(row.badge)}</text>`,
        );
      }
    }

    parts.push(
      `<rect x="${barX}" y="${y + 12}" width="${barW}" height="20" rx="6" fill="${theme.code}"/>`,
      `<rect x="${barX}" y="${y + 12}" width="${fillW}" height="20" rx="6" fill="${tone.bar}" fill-opacity="${highlight ? '0.94' : '0.72'}"/>`,
    );

    const rightX = width - padX;
    const secondary = [row.secondaryText, row.tertiaryText].filter(Boolean).join(' · ');
    parts.push(
      `<text x="${rightX}" y="${y + (secondary ? 21 : 27)}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="13.5" font-weight="700" fill="${highlight ? tone.text : theme.fg}">${escXml(row.primaryText)}</text>`,
    );
    if (secondary) {
      parts.push(
        `<text x="${rightX}" y="${y + 36}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="10.5" fill="${theme.fgMuted}">${escXml(secondary)}</text>`,
      );
    }
  });

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildDumbbellLatencySvg(params: {
  readonly meta: ExportMeta;
  readonly rows: readonly CellMeasurement[];
  readonly fwNameMap: Readonly<Record<string, string>>;
}): string {
  const theme = getExportTheme();
  const sorted = [...params.rows].sort((a, b) => a.p99Ms - b.p99Ms);
  const maxP99 = Math.max(...sorted.map((r) => r.p99Ms), 0.1);
  const width = 1080;
  const padX = 36;
  const topPad = 38;
  const rowH = 48;
  const axisH = 34;
  const bodyHeight = topPad + sorted.length * rowH + axisH + 14;

  const labelW = 190;
  const rightW = 240;
  const trackX = padX + labelW;
  const trackW = width - padX * 2 - labelW - rightW - 24;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  const parts: string[] = [];

  parts.push(
    `<circle cx="${padX + 6}" cy="20" r="5" fill="${theme.card}" stroke="${theme.fn}" stroke-width="2.2"/>`,
    `<text x="${padX + 18}" y="24" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="600" fill="${theme.fgSecondary}">Median (p50)</text>`,
    `<circle cx="${padX + 124}" cy="20" r="5" fill="${theme.fn}"/>`,
    `<text x="${padX + 136}" y="24" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="600" fill="${theme.fgSecondary}">Tail (p99)</text>`,
    `<line x1="${padX + 214}" y1="20" x2="${padX + 240}" y2="20" stroke="${theme.lineStrong}" stroke-width="3" stroke-linecap="round"/>`,
    `<text x="${padX + 248}" y="24" font-family="${EXPORT_FONT_SANS}" font-size="12" fill="${theme.fgMuted}">Jitter spread (lower is tighter)</text>`,
    `<text x="${width - padX}" y="24" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11" fill="${theme.fgSubtle}">Sorted by p99 · Lower is better</text>`,
  );

  for (const frac of ticks) {
    const gx = trackX + trackW * frac;
    parts.push(
      `<line x1="${gx}" y1="${topPad}" x2="${gx}" y2="${topPad + sorted.length * rowH}" stroke="${theme.lineSubtle}" stroke-dasharray="${frac === 0 ? '' : '3 3'}" stroke-width="1"/>`,
    );
  }

  sorted.forEach((row, idx) => {
    const y = topPad + idx * rowH;
    const cy = y + rowH / 2;
    const tone = resolveFrameworkExportTone(row.id, theme);
    const highlight = isNextRushId(row.id);
    const x50 = trackX + Math.min(1, row.p50Ms / maxP99) * trackW;
    const x99 = trackX + Math.min(1, row.p99Ms / maxP99) * trackW;
    const name = params.fwNameMap[row.id] ?? row.id;

    if (highlight) {
      parts.push(
        `<rect x="${padX - 10}" y="${y + 2}" width="${width - (padX - 10) * 2}" height="${rowH - 4}" rx="8" fill="${tone.wash}"/>`,
      );
    }
    if (idx > 0) {
      parts.push(
        `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
      );
    }

    parts.push(
      `<circle cx="${padX + 6}" cy="${cy}" r="4" fill="${tone.bar}"/>`,
      `<text x="${padX + 20}" y="${cy + 4.5}" font-family="${EXPORT_FONT_SANS}" font-size="13.5" font-weight="${highlight ? '700' : '600'}" fill="${highlight ? tone.text : theme.fg}">${escXml(name)}</text>`,
      `<line x1="${trackX}" y1="${cy}" x2="${trackX + trackW}" y2="${cy}" stroke="${theme.line}" stroke-width="1"/>`,
      `<rect x="${x50}" y="${cy - 4}" width="${Math.max(4, x99 - x50)}" height="8" rx="4" fill="${tone.bar}" fill-opacity="0.32" stroke="${tone.bar}" stroke-width="1"/>`,
      `<circle cx="${x50}" cy="${cy}" r="6" fill="${theme.card}" stroke="${tone.bar}" stroke-width="2.5"/>`,
      `<circle cx="${x99}" cy="${cy}" r="6" fill="${tone.bar}"/>`,
      `<text x="${width - padX}" y="${cy + 4.5}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="12.5" fill="${theme.fgMuted}">p50 ${escXml(row.p50)}  ·  <tspan font-weight="700" fill="${highlight ? tone.text : theme.fg}">p99 ${escXml(row.p99)}</tspan></text>`,
    );
  });

  const axisY = topPad + sorted.length * rowH + 22;
  parts.push(
    `<text x="${padX}" y="${axisY}" font-family="${EXPORT_FONT_MONO}" font-size="10.5" fill="${theme.fgSubtle}">Scale (ms)</text>`,
  );
  for (const frac of ticks) {
    const gx = trackX + trackW * frac;
    parts.push(
      `<text x="${gx}" y="${axisY}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="10.5" fill="${theme.fgSubtle}">${escXml(fmtMs(maxP99 * frac))}</text>`,
    );
  }

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildEditorialMatrixSvg(params: {
  readonly meta: ExportMeta;
  readonly suite: NextRushSuiteData;
  readonly activeConn: number;
  readonly matrixMetric: 'rps' | 'p99' | 'ratio';
  readonly columns: readonly BenchmarkFramework[];
  readonly groupedScenarios: ReadonlyArray<{
    readonly categoryLabel: string;
    readonly scenarios: readonly NextRushSuiteData['scenarios'][number][];
  }>;
}): string {
  const theme = getExportTheme();
  const { suite, activeConn, matrixMetric, columns, groupedScenarios } = params;
  const connOverall = suite.overallByConnection[String(activeConn)] ?? suite.overall;
  const primaryId = columns[0]?.id ?? '';
  const primaryTone = resolveFrameworkExportTone(primaryId, theme);
  const baselineStartIndex = columns.findIndex((c) => c.role === 'baseline');

  const padX = 28;
  const catW = 112;
  const nameW = 248;
  const colW = Math.max(122, Math.floor((1120 - padX * 2 - catW - nameW) / Math.max(1, columns.length)));
  const width = padX * 2 + catW + nameW + colW * columns.length;

  const flatRows: Array<{
    readonly kind: 'overall' | 'scenario';
    readonly category: string;
    readonly isGroupStart: boolean;
    readonly scenario?: NextRushSuiteData['scenarios'][number];
  }> = [{ kind: 'overall', category: 'Overall', isGroupStart: true }];

  groupedScenarios.forEach((g) => {
    g.scenarios.forEach((sc, idx) => {
      flatRows.push({
        kind: 'scenario',
        category: idx === 0 ? g.categoryLabel : '',
        isGroupStart: idx === 0,
        scenario: sc,
      });
    });
  });

  const headH = 54;
  const rowH = 50;
  const topY = 16;
  const bodyHeight = topY + headH + flatRows.length * rowH + 22;

  const colX = (idx: number) => padX + catW + nameW + idx * colW;
  const parts: string[] = [];

  parts.push(
    `<text x="${padX + 8}" y="${topY + 34}" font-family="${EXPORT_FONT_SANS}" font-size="11.5" font-weight="600" fill="${theme.fgSubtle}">Category</text>`,
    `<text x="${padX + catW + 8}" y="${topY + 34}" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="700" fill="${theme.fg}">Benchmark <tspan font-family="${EXPORT_FONT_MONO}" font-weight="500" fill="${theme.fgSubtle}">@ ${activeConn}c</tspan></text>`,
  );

  columns.forEach((fw, colIdx) => {
    const cx = colX(colIdx) + colW / 2;
    const tone = resolveFrameworkExportTone(fw.id, theme);
    const isHero = isNextRushId(fw.id);
    const sub =
      fw.role === 'baseline'
        ? 'baseline'
        : fw.track === 'cls'
          ? 'Class / DI'
          : fw.track === 'fn'
            ? 'Functional'
            : 'framework';
    parts.push(
      `<text x="${cx}" y="${topY + 25}" text-anchor="middle" font-family="${EXPORT_FONT_SANS}" font-size="13" font-weight="700" fill="${isHero ? tone.text : fw.role === 'baseline' ? theme.fgMuted : theme.fg}">${escXml(fw.short)}</text>`,
      `<text x="${cx}" y="${topY + 41}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="10" fill="${theme.fgSubtle}">${escXml(sub)}</text>`,
    );
  });

  parts.push(
    `<line x1="${padX}" y1="${topY + headH}" x2="${width - padX}" y2="${topY + headH}" stroke="${theme.line}" stroke-width="1.5"/>`,
  );

  const overallFwRatios = connOverall
    .filter((r) => {
      const meta = suite.frameworks.find((f) => f.id === r.id);
      return meta && meta.role !== 'baseline';
    })
    .map((r) => r.ratio);
  const overallWinnerRatio = overallFwRatios.length > 0 ? Math.max(...overallFwRatios) : 0;

  flatRows.forEach((item, rIdx) => {
    const y = topY + headH + rIdx * rowH;

    if (item.kind === 'overall') {
      parts.push(
        `<rect x="${padX}" y="${y}" width="${width - padX * 2}" height="${rowH}" fill="${theme.page}"/>`,
        `<text x="${padX + 8}" y="${y + 30}" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="600" fill="${theme.fgMuted}">Overall</text>`,
        `<text x="${padX + catW + 8}" y="${y + 23}" font-family="${EXPORT_FONT_SANS}" font-size="13" font-weight="700" fill="${theme.fg}">Geometric Mean</text>`,
        `<text x="${padX + catW + 8}" y="${y + 39}" font-family="${EXPORT_FONT_MONO}" font-size="10.5" fill="${theme.fgSubtle}">vs Raw @ ${activeConn}c (like-for-like)</text>`,
      );

      columns.forEach((fw, colIdx) => {
        const row = connOverall.find((r) => r.id === fw.id);
        const cx = colX(colIdx) + colW / 2;
        const tone = resolveFrameworkExportTone(fw.id, theme);
        const isWin =
          fw.role !== 'baseline' &&
          row !== undefined &&
          Math.abs(row.ratio - overallWinnerRatio) < 0.0005;
        if (isWin) {
          parts.push(
            `<rect x="${colX(colIdx)}" y="${y}" width="${colW}" height="${rowH}" fill="${isNextRushId(fw.id) ? tone.wash : theme.winnerNeutralWash}"/>`,
          );
        }
        parts.push(
          `<text x="${cx}" y="${y + 23}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="14.5" font-weight="${isWin || fw.id === primaryId ? '700' : '500'}" fill="${isWin && isNextRushId(fw.id) ? tone.text : fw.role === 'baseline' ? theme.fgMuted : theme.fg}">${row ? `${(row.ratio * 100).toFixed(1)}%` : '—'}</text>`,
          row
            ? `<text x="${cx}" y="${y + 39}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="10" fill="${theme.fgSubtle}">${row.ratio.toFixed(3)}×</text>`
            : '',
        );
      });

      parts.push(
        `<line x1="${padX}" y1="${y + rowH}" x2="${width - padX}" y2="${y + rowH}" stroke="${theme.line}" stroke-width="1.5"/>`,
      );
      return;
    }

    const sc = item.scenario;
    if (!sc) return;

    if (item.isGroupStart && rIdx > 1) {
      parts.push(
        `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" stroke="${theme.line}" stroke-width="1"/>`,
      );
    }

    const rowCells = suite.cells[sc.id]?.[String(activeConn)] ?? [];
    const byFw = Object.fromEntries(rowCells.map((c) => [c.id, c]));
    const fwMeasurements = rowCells.filter((c) => {
      const m = suite.frameworks.find((f) => f.id === c.id);
      return m && m.role !== 'baseline';
    });
    const bestVal =
      fwMeasurements.length > 0
        ? matrixMetric === 'p99'
          ? Math.min(...fwMeasurements.map((c) => c.p99Ms))
          : matrixMetric === 'ratio'
            ? Math.max(...fwMeasurements.map((c) => c.ratio))
            : Math.max(...fwMeasurements.map((c) => c.rps))
        : 0;

    if (item.category) {
      parts.push(
        `<text x="${padX + 8}" y="${y + 30}" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="600" fill="${theme.fgMuted}">${escXml(item.category)}</text>`,
      );
    }
    const endpoint =
      sc.fairness === 'idiomatic'
        ? 'idiomatic'
        : `${sc.method} ${sc.path.length > 26 ? `${sc.path.slice(0, 24)}…` : sc.path}`;
    parts.push(
      `<text x="${padX + catW + 8}" y="${y + 23}" font-family="${EXPORT_FONT_SANS}" font-size="13" font-weight="600" fill="${theme.fg}">${escXml(sc.name)}</text>`,
      `<text x="${padX + catW + 8}" y="${y + 39}" font-family="${EXPORT_FONT_MONO}" font-size="10" fill="${theme.fgSubtle}">${escXml(endpoint)}</text>`,
    );

    columns.forEach((fw, colIdx) => {
      const cell = byFw[fw.id];
      const cx = colX(colIdx) + colW / 2;
      const tone = resolveFrameworkExportTone(fw.id, theme);
      const isWin =
        fw.role !== 'baseline' &&
        cell !== undefined &&
        (matrixMetric === 'p99'
          ? cell.p99Ms <= bestVal * 1.005
          : matrixMetric === 'ratio'
            ? cell.ratio >= bestVal - 0.0005
            : cell.rps >= bestVal * 0.998);

      if (isWin) {
        parts.push(
          `<rect x="${colX(colIdx)}" y="${y}" width="${colW}" height="${rowH}" fill="${isNextRushId(fw.id) ? tone.wash : theme.winnerNeutralWash}"/>`,
        );
      }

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

      parts.push(
        `<text x="${cx}" y="${y + 23}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="13.5" font-weight="${isWin ? '700' : '400'}" fill="${isWin && isNextRushId(fw.id) ? tone.text : fw.role === 'baseline' ? theme.fgMuted : isWin ? theme.fg : theme.fgSecondary}">${escXml(primaryText)}</text>`,
        secondaryText
          ? `<text x="${cx}" y="${y + 39}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="10" fill="${theme.fgSubtle}">${escXml(secondaryText)}</text>`
          : '',
      );
    });

    parts.push(
      `<line x1="${padX}" y1="${y + rowH}" x2="${width - padX}" y2="${y + rowH}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
    );
  });

  if (baselineStartIndex > 0) {
    const bx = colX(baselineStartIndex);
    parts.push(
      `<line x1="${bx}" y1="${topY}" x2="${bx}" y2="${topY + headH + flatRows.length * rowH}" stroke="${theme.lineStrong}" stroke-dasharray="4 4" stroke-width="1"/>`,
    );
  }

  if (columns.length > 0) {
    parts.push(
      `<rect x="${colX(0)}" y="${topY}" width="${colW}" height="${headH + flatRows.length * rowH}" fill="none" stroke="${primaryTone.bar}" stroke-width="1.8" rx="4"/>`,
    );
  }

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildDualScalingCurvesSvg(params: {
  readonly meta: ExportMeta;
  readonly suite: NextRushSuiteData;
  readonly scenarioId: string;
}): string {
  const theme = getExportTheme();
  const { suite, scenarioId } = params;
  const conns = suite.connections;
  const isOverall = scenarioId === '__overall__';

  const width = 1140;
  const panelGap = 28;
  const padX = 36;
  const panelW = (width - padX * 2 - panelGap) / 2;
  const panelH = 290;
  const legendH = 54;
  const bodyHeight = 20 + panelH + legendH + 16;

  const renderPanel = (
    offsetX: number,
    metric: 'rps' | 'p99',
    title: string,
    sub: string,
  ): string => {
    const series = suite.frameworks.map((fw) => {
      const pts = conns.map((c) => {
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
        const val = match ? (metric === 'rps' ? match.rps : match.p99Ms) : 0;
        return {
          conn: c,
          value: val,
          label: match ? (metric === 'rps' ? fmtCompactRps(match.rps) : match.p99) : 'n/a',
        };
      });
      return { fw, pts };
    });

    const allVals = series.flatMap((s) => s.pts.map((p) => p.value)).filter((v) => v > 0);
    const maxVal = Math.max(...allVals, 1);
    const minVal = allVals.length > 0 ? Math.min(...allVals) : 0;
    const spread = maxVal - minVal;
    const useTightFloor = metric === 'rps' && minVal > 0 && spread < maxVal * 0.55;
    const yMin = useTightFloor ? Math.max(0, minVal - spread * 0.35) : 0;
    const yMax = metric === 'rps' ? maxVal + Math.max(spread * 0.22, maxVal * 0.05) : maxVal * 1.18;
    const ySpan = Math.max(yMax - yMin, 1e-6);

    const pPadL = 62;
    const pPadR = 162;
    const pPadT = 48;
    const pPadB = 38;
    const plotW = panelW - pPadL - pPadR;
    const plotH = panelH - pPadT - pPadB;

    const xFor = (i: number) =>
      conns.length <= 1 ? pPadL + plotW / 2 : pPadL + (i / (conns.length - 1)) * plotW;
    const yFor = (v: number) => pPadT + plotH - ((v - yMin) / ySpan) * plotH;

    const out: string[] = [
      `<g transform="translate(${offsetX}, 20)">`,
      `<rect x="0" y="0" width="${panelW}" height="${panelH}" rx="12" fill="${theme.elevated}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
      `<text x="18" y="24" font-family="${EXPORT_FONT_SANS}" font-size="13.5" font-weight="700" fill="${theme.fg}">${escXml(title)}</text>`,
      `<text x="${panelW - 18}" y="24" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="10.5" fill="${theme.fgMuted}">${escXml(sub)}</text>`,
    ];

    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const val = yMin + ySpan * frac;
      const y = yFor(val);
      const tickLabel =
        isOverall && metric === 'rps'
          ? `${val.toFixed(0)}%`
          : metric === 'rps'
            ? fmtCompactRps(val)
            : fmtMs(val);
      out.push(
        `<line x1="${pPadL}" y1="${y}" x2="${panelW - pPadR}" y2="${y}" stroke="${theme.lineSubtle}" stroke-dasharray="${frac === 0 ? '' : '3 3'}"/>`,
        `<text x="${pPadL - 8}" y="${y + 3.5}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="10" fill="${theme.fgSubtle}">${escXml(tickLabel)}</text>`,
      );
    }

    conns.forEach((c, idx) => {
      const x = xFor(idx);
      out.push(
        `<line x1="${x}" y1="${pPadT}" x2="${x}" y2="${panelH - pPadB}" stroke="${theme.lineSubtle}"/>`,
        `<text x="${x}" y="${panelH - 14}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="11.5" font-weight="700" fill="${theme.fgSecondary}">${c}c</text>`,
      );
    });

    const endLabels = series
      .map(({ fw, pts }) => {
        const last = pts[pts.length - 1];
        const rawY = yFor(last?.value ?? yMin);
        return { fw, last, rawY, y: rawY };
      })
      .sort((a, b) => a.rawY - b.rawY);

    const minLabelGap = 17;
    for (let i = 1; i < endLabels.length; i++) {
      if (endLabels[i].y - endLabels[i - 1].y < minLabelGap) {
        endLabels[i].y = endLabels[i - 1].y + minLabelGap;
      }
    }
    const maxAllowedY = panelH - pPadB + 4;
    if (endLabels.length > 0 && endLabels[endLabels.length - 1].y > maxAllowedY) {
      endLabels[endLabels.length - 1].y = maxAllowedY;
      for (let i = endLabels.length - 2; i >= 0; i--) {
        if (endLabels[i + 1].y - endLabels[i].y < minLabelGap) {
          endLabels[i].y = endLabels[i + 1].y - minLabelGap;
        }
      }
    }

    series.forEach(({ fw, pts }) => {
      const tone = resolveFrameworkExportTone(fw.id, theme);
      const isHero = isNextRushId(fw.id);
      const isRaw = fw.role === 'baseline';
      const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xFor(idx)} ${yFor(p.value)}`).join(' ');
      out.push(
        `<path d="${d}" fill="none" stroke="${tone.bar}" stroke-width="${isHero ? 3 : 2}" stroke-dasharray="${isRaw ? '5 4' : ''}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
      pts.forEach((p, idx) => {
        const cx = xFor(idx);
        const cy = yFor(p.value);
        out.push(
          `<circle cx="${cx}" cy="${cy}" r="${isHero ? 4.8 : 3.5}" fill="${theme.card}" stroke="${tone.bar}" stroke-width="2.2"/>`,
        );
      });
    });

    const lastX = xFor(conns.length - 1);
    endLabels.forEach(({ fw, last, rawY, y }) => {
      const tone = resolveFrameworkExportTone(fw.id, theme);
      const isHero = isNextRushId(fw.id);
      out.push(
        `<line x1="${lastX + 6}" y1="${rawY}" x2="${lastX + 14}" y2="${y}" stroke="${tone.bar}" stroke-opacity="0.55" stroke-width="1"/>`,
        `<text x="${lastX + 18}" y="${y + 3.5}" font-family="${EXPORT_FONT_MONO}" font-size="10" font-weight="${isHero ? '700' : '600'}" fill="${isHero ? tone.text : theme.fgSecondary}">${escXml(`${fw.short} ${last?.label ?? ''}`)}</text>`,
      );
    });

    out.push(`</g>`);
    return out.join('');
  };

  const parts: string[] = [
    renderPanel(
      padX,
      'rps',
      isOverall ? 'Overall Geomean (% of Raw)' : 'Throughput Scaling (req/s)',
      'Higher is better',
    ),
    renderPanel(
      padX + panelW + panelGap,
      'p99',
      isOverall ? 'Mean Tail Latency (p99 ms)' : 'Tail Latency Scaling (p99 ms)',
      'Lower is better',
    ),
  ];

  let lx = padX;
  const ly = 20 + panelH + 22;
  suite.frameworks.forEach((fw) => {
    const tone = resolveFrameworkExportTone(fw.id, theme);
    const w = Math.max(88, Math.round(fw.short.length * 7.5 + 34));
    parts.push(
      `<g transform="translate(${lx}, ${ly})">`,
      `<rect x="0" y="0" width="${w}" height="26" rx="6" fill="${theme.elevated}" stroke="${theme.line}" stroke-width="1"/>`,
      `<circle cx="13" cy="13" r="4" fill="${tone.bar}"/>`,
      `<text x="24" y="17" font-family="${EXPORT_FONT_SANS}" font-size="11.5" font-weight="600" fill="${isNextRushId(fw.id) ? tone.text : theme.fgSecondary}">${escXml(fw.short)}</text>`,
      `</g>`,
    );
    lx += w + 10;
  });

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildMatchupSvg(params: {
  readonly meta: ExportMeta;
  readonly leftId: string;
  readonly rightId: string;
  readonly leftName: string;
  readonly rightName: string;
  readonly rows: ReadonlyArray<{
    readonly name: string;
    readonly leftRps: number;
    readonly leftP99: string;
    readonly rightRps: number;
    readonly rightP99: string;
    readonly pctDiff: number;
  }>;
}): string {
  const theme = getExportTheme();
  const width = 1080;
  const padX = 36;
  const rowH = 62;
  const topPad = 18;
  const bodyHeight = topPad + Math.max(1, params.rows.length) * rowH + 18;

  const leftTone = resolveFrameworkExportTone(params.leftId, theme);
  const rightTone = resolveFrameworkExportTone(params.rightId, theme);
  const labelW = 165;
  const fwNameW = 128;
  const valueW = 152;
  const diffW = 86;
  const barX = padX + labelW + fwNameW;
  const barW = width - padX * 2 - labelW - fwNameW - valueW - diffW - 24;

  const parts: string[] = [];

  params.rows.forEach((row, idx) => {
    const y = topPad + idx * rowH;
    const maxPair = Math.max(row.leftRps, row.rightRps, 1);
    const leftW = Math.max(6, Math.round((row.leftRps / maxPair) * barW));
    const rightW = Math.max(6, Math.round((row.rightRps / maxPair) * barW));
    const ahead = row.pctDiff >= 0;

    if (idx > 0) {
      parts.push(
        `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
      );
    }

    parts.push(
      `<text x="${padX}" y="${y + 35}" font-family="${EXPORT_FONT_SANS}" font-size="13.5" font-weight="600" fill="${theme.fg}">${escXml(row.name)}</text>`,
      `<text x="${padX + labelW}" y="${y + 24}" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="700" fill="${leftTone.text}">${escXml(params.leftName)}</text>`,
      `<rect x="${barX}" y="${y + 12}" width="${barW}" height="15" rx="4" fill="${theme.code}"/>`,
      `<rect x="${barX}" y="${y + 12}" width="${leftW}" height="15" rx="4" fill="${leftTone.bar}"/>`,
      `<text x="${barX + barW + valueW}" y="${y + 24}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11.5" font-weight="700" fill="${theme.fg}">${escXml(fmtRps(row.leftRps))} · ${escXml(row.leftP99)}</text>`,
      `<text x="${padX + labelW}" y="${y + 47}" font-family="${EXPORT_FONT_SANS}" font-size="12" fill="${theme.fgMuted}">${escXml(params.rightName)}</text>`,
      `<rect x="${barX}" y="${y + 35}" width="${barW}" height="15" rx="4" fill="${theme.code}"/>`,
      `<rect x="${barX}" y="${y + 35}" width="${rightW}" height="15" rx="4" fill="${rightTone.bar}" fill-opacity="0.72"/>`,
      `<text x="${barX + barW + valueW}" y="${y + 47}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11.5" fill="${theme.fgMuted}">${escXml(fmtRps(row.rightRps))} · ${escXml(row.rightP99)}</text>`,
      `<rect x="${width - padX - 72}" y="${y + 19}" width="72" height="24" rx="6" fill="${ahead ? theme.okWash : theme.code}" stroke="${ahead ? theme.ok : theme.line}" stroke-width="1"/>`,
      `<text x="${width - padX - 36}" y="${y + 35}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="12" font-weight="700" fill="${ahead ? theme.okText : theme.fgMuted}">${ahead ? '+' : ''}${row.pctDiff.toFixed(1)}%</text>`,
    );
  });

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildSaltyAomScatterSvg(params: {
  readonly meta: ExportMeta;
  readonly rows: readonly SaltyAomRow[];
}): string {
  const theme = getExportTheme();
  const rows = params.rows;
  const maxRps = Math.max(...rows.map((r) => r.geomean), 1) * 1.12;
  const maxMem = Math.max(...rows.map((r) => r.memAfterMb), 1) * 1.1;
  const minMem = Math.max(0, Math.min(...rows.map((r) => r.memAfterMb)) * 0.8);

  const width = 1040;
  const bodyHeight = 420;
  const padL = 86;
  const padR = 46;
  const padT = 32;
  const padB = 58;
  const plotW = width - padL - padR;
  const plotH = bodyHeight - padT - padB;

  const xFor = (mem: number) =>
    padL + ((mem - minMem) / Math.max(1, maxMem - minMem)) * plotW;
  const yFor = (rps: number) => padT + plotH - (rps / maxRps) * plotH;

  const parts: string[] = [
    `<rect x="${padL}" y="${padT}" width="${plotW * 0.45}" height="${plotH * 0.48}" rx="8" fill="${theme.okWash}"/>`,
    `<text x="${padL + 14}" y="${padT + 22}" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="700" fill="${theme.okText}">High Speed · Low Memory Sweet Spot</text>`,
  ];

  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const y = padT + plotH - frac * plotH;
    const x = padL + frac * plotW;
    const mem = minMem + frac * (maxMem - minMem);
    parts.push(
      `<line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="${theme.lineSubtle}" stroke-dasharray="${frac === 0 ? '' : '3 3'}"/>`,
      `<text x="${padL - 10}" y="${y + 4}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11" fill="${theme.fgSubtle}">${escXml(fmtCompactRps(frac * maxRps))}</text>`,
      `<line x1="${x}" y1="${padT}" x2="${x}" y2="${bodyHeight - padB}" stroke="${theme.lineSubtle}" stroke-dasharray="${frac === 0 ? '' : '3 3'}"/>`,
      `<text x="${x}" y="${bodyHeight - padB + 20}" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="11" fill="${theme.fgSubtle}">${Math.round(mem)} MB</text>`,
    );
  }

  parts.push(
    `<text x="${padL + plotW / 2}" y="${bodyHeight - 14}" text-anchor="middle" font-family="${EXPORT_FONT_SANS}" font-size="12" font-weight="600" fill="${theme.fgMuted}">After-Load RSS Memory (MB · lower is better)</text>`,
  );

  rows.forEach((row) => {
    const tone = resolveFrameworkExportTone(row.id, theme);
    const highlight = isNextRushId(row.id);
    const cx = xFor(row.memAfterMb);
    const cy = yFor(row.geomean);
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="${highlight ? 8.5 : 6}" fill="${tone.bar}" fill-opacity="${highlight ? 0.96 : 0.68}" stroke="${theme.card}" stroke-width="${highlight ? 2.5 : 1.5}"/>`,
    );
    if (
      highlight ||
      row.id === 'fastify' ||
      row.id === 'hono' ||
      row.id === 'elysia' ||
      row.id === 'nest' ||
      row.id === 'express'
    ) {
      const dx = row.id === 'fastify' || row.id === 'hono' ? 0 : 12;
      const dy = row.id === 'fastify' ? -12 : row.id === 'hono' ? 16 : 4;
      const anchor = row.id === 'fastify' || row.id === 'hono' ? 'middle' : 'start';
      parts.push(
        `<text x="${cx + dx}" y="${cy + dy}" text-anchor="${anchor}" font-family="${EXPORT_FONT_MONO}" font-size="11.5" font-weight="${highlight ? '700' : '600'}" fill="${highlight ? tone.text : theme.fgSecondary}">${escXml(row.id)}</text>`,
      );
    }
  });

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}

export function buildRadarProfileSvg(params: {
  readonly meta: ExportMeta;
  readonly suite: NextRushSuiteData;
  readonly activeConn: number;
}): string {
  const theme = getExportTheme();
  const { suite, activeConn } = params;
  const axes = suite.scenarios.filter(
    (s) => s.fairness === 'like-for-like' && (suite.cells[s.id]?.[String(activeConn)]?.length ?? 0) > 0,
  );

  const width = 1040;
  const bodyHeight = 520;
  const cx = 360;
  const cy = 255;
  const radius = 178;
  const n = Math.max(3, axes.length);

  const angleFor = (i: number) => -Math.PI / 2 + (i / n) * Math.PI * 2;
  const ptFor = (i: number, pct: number) => {
    const r = (pct / 100) * radius;
    const a = angleFor(i);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  };

  const parts: string[] = [];

  for (const ring of [25, 50, 75, 100]) {
    const ringPts = axes
      .map((_, i) => {
        const p = ptFor(i, ring);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
    parts.push(
      `<polygon points="${ringPts}" fill="none" stroke="${ring === 100 ? theme.lineStrong : theme.lineSubtle}" stroke-dasharray="${ring === 100 ? '' : '3 3'}" stroke-width="1"/>`,
      `<text x="${cx + 6}" y="${cy - (ring / 100) * radius + 11}" font-family="${EXPORT_FONT_MONO}" font-size="9.5" fill="${theme.fgSubtle}">${ring}%</text>`,
    );
  }

  axes.forEach((sc, i) => {
    const outer = ptFor(i, 100);
    const lbl = ptFor(i, 118);
    const a = angleFor(i);
    const cos = Math.cos(a);
    const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
    parts.push(
      `<line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
      `<text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 4).toFixed(1)}" text-anchor="${anchor}" font-family="${EXPORT_FONT_SANS}" font-size="11.5" font-weight="600" fill="${theme.fgSecondary}">${escXml(sc.name)}</text>`,
    );
  });

  const bestByScenario = new Map<string, number>();
  axes.forEach((sc) => {
    const rows = suite.cells[sc.id]?.[String(activeConn)] ?? [];
    bestByScenario.set(sc.id, Math.max(...rows.map((r) => r.rps), 1));
  });

  const orderedFws = [...suite.frameworks].sort((a, b) => {
    const aHero = isNextRushId(a.id) ? 1 : 0;
    const bHero = isNextRushId(b.id) ? 1 : 0;
    return aHero - bHero;
  });

  orderedFws.forEach((fw) => {
    const tone = resolveFrameworkExportTone(fw.id, theme);
    const isHero = isNextRushId(fw.id);
    const isRaw = fw.role === 'baseline';
    const coords = axes.map((sc, i) => {
      const cell = (suite.cells[sc.id]?.[String(activeConn)] ?? []).find((r) => r.id === fw.id);
      const best = bestByScenario.get(sc.id) ?? 1;
      const pct = cell ? Math.min(100, (cell.rps / best) * 100) : 0;
      return ptFor(i, pct);
    });
    const poly = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    parts.push(
      `<polygon points="${poly}" fill="${tone.bar}" fill-opacity="${isHero ? '0.18' : isRaw ? '0.03' : '0.07'}" stroke="${tone.bar}" stroke-width="${isHero ? '2.6' : '1.6'}" stroke-dasharray="${isRaw ? '5 4' : ''}"/>`,
    );
    coords.forEach((p) => {
      parts.push(
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isHero ? 3.8 : 2.6}" fill="${theme.card}" stroke="${tone.bar}" stroke-width="1.8"/>`,
      );
    });
  });

  const sideX = 720;
  let sideY = 48;
  parts.push(
    `<text x="${sideX}" y="${sideY}" font-family="${EXPORT_FONT_MONO}" font-size="10.5" font-weight="700" fill="${theme.fgSubtle}">FRAMEWORKS (% OF SCENARIO BEST)</text>`,
  );
  sideY += 20;

  const connOverall = suite.overallByConnection[String(activeConn)] ?? suite.overall;
  suite.frameworks.forEach((fw) => {
    const tone = resolveFrameworkExportTone(fw.id, theme);
    const isHero = isNextRushId(fw.id);
    const ov = connOverall.find((r) => r.id === fw.id);
    parts.push(
      `<rect x="${sideX}" y="${sideY}" width="280" height="40" rx="8" fill="${isHero ? tone.wash : theme.elevated}" stroke="${isHero ? tone.bar : theme.line}" stroke-width="1"/>`,
      `<circle cx="${sideX + 16}" cy="${sideY + 20}" r="5" fill="${tone.bar}"/>`,
      `<text x="${sideX + 30}" y="${sideY + 24}" font-family="${EXPORT_FONT_SANS}" font-size="13" font-weight="${isHero ? '700' : '600'}" fill="${isHero ? tone.text : theme.fg}">${escXml(fw.short)}</text>`,
      `<text x="${sideX + 266}" y="${sideY + 24}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="12.5" font-weight="700" fill="${isHero ? tone.text : theme.fgSecondary}">${ov ? `${(ov.ratio * 100).toFixed(1)}%` : '—'}</text>`,
    );
    sideY += 50;
  });

  return wrapExportCardSvg({
    width,
    bodyHeight,
    meta: params.meta,
    theme,
    bodySvg: parts.join(''),
  });
}
