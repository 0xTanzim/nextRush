/** Presentation helpers shared by the report section builders. */

export const rankLabel = (rank, shared = false) => (rank === null ? '—' : `${shared ? '=' : ''}${rank}`);

export const sharesRank = (rows, row) => rows.filter((r) => r.rank === row.rank).length > 1;

export function ratioText(ci) {
  if (!ci || typeof ci.ratio !== 'number' || !Number.isFinite(ci.ratio)) return '—';
  return ci.ratio.toFixed(3);
}

export function intervalText(ci) {
  if (!ci || typeof ci.ratio !== 'number' || !Number.isFinite(ci.ratio)) return '—';
  if (!ci.resolved || !Number.isFinite(ci.lo) || !Number.isFinite(ci.hi)) return 'n/a (needs ≥2 runs per cell)';
  return `${ci.lo.toFixed(3)}–${ci.hi.toFixed(3)}`;
}

export const int = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : 'N/A');

/** Signed throughput delta against the baseline; positive means faster. */
export function delta(overheadPct) {
  if (typeof overheadPct !== 'number' || !Number.isFinite(overheadPct)) return '—';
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

const escapeCell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export const table = (header, rows) => [
  `| ${header.map(escapeCell).join(' | ')} |`,
  `|${header.map(() => '---').join('|')}|`,
  ...rows.map((cells) => `| ${cells.map(escapeCell).join(' | ')} |`),
];

export const fairnessTag = (identicalOutput) => (identicalOutput ? 'like-for-like' : '⚠️ idiomatic');
