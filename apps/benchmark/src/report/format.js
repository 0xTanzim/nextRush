/** Presentation helpers shared by the report section builders. */

export const rankLabel = (rank, shared = false) => (rank === null ? '—' : `${shared ? '=' : ''}${rank}`);

export const sharesRank = (rows, row) => rows.filter((r) => r.rank === row.rank).length > 1;

export function ratioText(ci) {
  if (!ci || ci.ratio === null || ci.ratio === undefined) return '—';
  return ci.ratio.toFixed(3);
}

export function intervalText(ci) {
  if (!ci || ci.ratio === null || ci.ratio === undefined) return '—';
  if (!ci.resolved) return 'n/a (needs ≥2 runs per cell)';
  return `${ci.lo.toFixed(3)}–${ci.hi.toFixed(3)}`;
}

export const int = (n) => (typeof n === 'number' ? Math.round(n).toLocaleString('en-US') : 'N/A');

/** Signed throughput delta against the baseline; positive means faster. */
export function delta(overheadPct) {
  if (overheadPct === null || overheadPct === undefined) return '—';
  if (overheadPct === 0) return 'baseline';
  const signed = -overheadPct;
  return `${signed > 0 ? '+' : ''}${signed.toFixed(1)}%`;
}

/** RPS with dispersion — a single-run profile has no stddev worth printing. */
export function rps(cell, singleRun) {
  if (!cell) return '—';
  return singleRun
    ? int(cell.rps)
    : `${int(cell.rps)} ± ${int(cell.stddev)}`;
}

export const table = (header, rows) => [
  `| ${header.join(' | ')} |`,
  `|${header.map(() => '---').join('|')}|`,
  ...rows.map((cells) => `| ${cells.join(' | ')} |`),
];

export const fairnessTag = (identicalOutput) => (identicalOutput ? 'like-for-like' : '⚠️ idiomatic');
