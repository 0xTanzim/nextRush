/**
 * Ratio gates are noisy under load. Cold start already re-measures once before
 * failing; inproc POST ratios need the same one-shot retry.
 */
export function resolveRatioWithOneShotRetry({ name, firstRatio, max, remeasure, row }) {
  if (max === undefined || !(firstRatio > max)) return firstRatio;
  const retryRatio = remeasure();
  if (Number.isFinite(retryRatio)) {
    row(
      'WARN',
      `${name}.retry`,
      `${String(firstRatio)} -> ${String(retryRatio)} (first measure exceeded max ${String(max)}; gated on retry)`
    );
    return retryRatio;
  }
  row(
    'WARN',
    `${name}.retry`,
    `${String(firstRatio)} kept (retry produced no finite samples; gated on first measure)`
  );
  return firstRatio;
}
