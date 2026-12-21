import { UsageError } from './cli-error.js';

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

const DURATION_PATTERN = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/;
const SECONDS_PER_UNIT = { ms: 0.001, s: 1, m: 60, h: 3600 };

export function parseDuration(input) {
  const match = typeof input === 'string' ? DURATION_PATTERN.exec(input) : null;
  if (!match) throw new Error(`Invalid duration: ${JSON.stringify(input)} (expected <number><ms|s|m|h>)`);
  return Number(match[1]) * SECONDS_PER_UNIT[match[2]];
}

export function normalizeDurationArg(raw) {
  const value = String(raw);
  return /^\d+$/.test(value) ? `${value}s` : value;
}

const DRIVER_DURATION = /^(\d+)(s|m|h)$/;

export function validateDriverDuration(value, { flag, allowZero = false, shown = value }) {
  const match = DRIVER_DURATION.exec(String(value));
  if (!match || (!allowZero && Number(match[1]) === 0)) {
    throw new UsageError(
      `invalid ${flag} value: "${shown}" (expected a whole number with s, m, or h${allowZero ? '' : ', greater than zero'})`
    );
  }
  return String(value);
}
