import { PATTERNS, SIZE_UNITS } from '../constants.js';

function badLimit(limit: unknown): never {
  // ax-allow: web-spec
  throw new TypeError(
    `Invalid body-parser size limit: ${String(limit)}. Expected finite non-negative number or b/kb/mb/gb string.`
  );
}

export function parseLimit(
  limit: number | string | undefined,
  defaultLimit: number
): number {
  if (limit === undefined) {
    return defaultLimit;
  }

  if (typeof limit === 'number') {
    if (!Number.isFinite(limit) || limit < 0) badLimit(limit);
    return Math.floor(limit);
  }

  if (typeof limit !== 'string') badLimit(limit);

  const match = PATTERNS.SIZE_LIMIT.exec(limit.trim());
  if (!match) badLimit(limit);

  const value = parseFloat(match[1] ?? '0');
  const multiplier = SIZE_UNITS[(match[2] ?? 'b').toLowerCase()];
  if (!Number.isFinite(value) || multiplier === undefined) badLimit(limit);

  const bytes = Math.floor(value * multiplier);
  if (!Number.isFinite(bytes) || bytes < 0) badLimit(limit);
  return bytes;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  const base = 1024;
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(base)),
    units.length - 1
  );

  const value = bytes / Math.pow(base, exponent);
  const unit = units[exponent] ?? 'B';

  return `${value.toFixed(exponent === 0 ? 0 : 2)} ${unit}`;
}
