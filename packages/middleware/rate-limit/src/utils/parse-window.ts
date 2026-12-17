import { TIME_UNITS, WINDOW_PATTERN } from '../constants';
import { RateLimitConfigError } from '../errors';

export function parseWindow(window: string | number): number {
  if (typeof window === 'number') {
    return window;
  }

  const match = window.match(WINDOW_PATTERN);

  if (!match?.[1] || !match[2]) {
    throw new RateLimitConfigError(
      'RATE_LIMIT_INVALID_WINDOW',
      `Invalid window format: "${window}". Use format like "1s", "30s", "1m", "5m", "1h", "1d" or milliseconds.`
    );
  }

  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();

  const multiplier = TIME_UNITS[unit];
  if (!multiplier) {
    throw new RateLimitConfigError('RATE_LIMIT_UNKNOWN_TIME_UNIT', `Unknown time unit: "${unit}"`);
  }

  return Math.floor(value * multiplier);
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${String(ms)}ms`;
  if (ms < 60_000) return `${String(Math.round(ms / 1000))}s`;
  if (ms < 3_600_000) return `${String(Math.round(ms / 60_000))}m`;
  if (ms < 86_400_000) return `${String(Math.round(ms / 3_600_000))}h`;
  return `${String(Math.round(ms / 86_400_000))}d`;
}
