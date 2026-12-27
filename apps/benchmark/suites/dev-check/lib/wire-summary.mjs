import { median as medianOf } from '../../../src/core/stats.js';

export function summarizeWire(runs) {
  if (!Array.isArray(runs) || runs.length === 0) {
    throw new TypeError('summarizeWire requires at least one run');
  }
  if (runs.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new TypeError('summarizeWire runs must be finite non-negative numbers');
  }
  const values = runs;

  const sorted = [...values].sort((a, b) => a - b);
  const median = medianOf(sorted);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];

  return {
    median,
    min,
    max,
    display: `${String(Math.round(median))} rps (${String(Math.round(min))}–${String(Math.round(max))})`,
  };
}
