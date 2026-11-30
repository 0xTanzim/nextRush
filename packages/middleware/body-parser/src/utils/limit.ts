/**
 * @nextrush/body-parser - Size Limit Utilities
 *
 * Parse and validate size limits.
 *
 * @packageDocumentation
 */

import { PATTERNS, SIZE_UNITS } from '../constants.js';

/**
 * Parse a size limit string to bytes.
 *
 * Supports formats:
 * - Number: `1048576` (bytes)
 * - String with unit: `'1mb'`, `'100kb'`, `'1gb'`
 *
 * @param limit - Size limit (number or string)
 * @param defaultLimit - Default value if parsing fails
 * @returns Size in bytes
 *
 * @example
 * ```typescript
 * parseLimit('1mb', 0);      // 1048576
 * parseLimit('100kb', 0);    // 102400
 * parseLimit(1024, 0);       // 1024
 * parseLimit(undefined, 100); // 100
 * ```
 */
function badLimit(limit: unknown): never {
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

/**
 * Format bytes to human-readable string.
 *
 * @param bytes - Size in bytes
 * @returns Formatted string (e.g., '1.5 MB')
 */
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
