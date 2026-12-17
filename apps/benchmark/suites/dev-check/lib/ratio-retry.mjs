/**
 * Ratio gates are noisy under load. When the first sample exceeds max, re-measure
 * once and gate on the better (lower) of the two samples so a single high spike
 * cannot fail the gate while a true regression stays high on both.
 */
export function resolveRatioWithOneShotRetry({ name, firstRatio, max, remeasure, row }) {
  if (max === undefined || !(firstRatio > max)) return firstRatio;
  const retryRatio = remeasure();
  if (Number.isFinite(retryRatio)) {
    const best = Math.min(firstRatio, retryRatio);
    row(
      'WARN',
      `${name}.retry`,
      `${String(firstRatio)} -> ${String(retryRatio)} (first measure exceeded max ${String(max)}; gated on best of first/retry = ${String(best)})`
    );
    return best;
  }
  row(
    'WARN',
    `${name}.retry`,
    `${String(firstRatio)} kept (retry produced no finite samples; gated on first measure)`
  );
  return firstRatio;
}
