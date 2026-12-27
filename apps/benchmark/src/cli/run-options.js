import { UsageError } from '../core/cli-error.js';
import { normalizeDurationArg, validateDriverDuration } from '../core/time.js';
import { driverIds } from '../drivers/index.js';

export function parseConnectionsOverride(raw) {
  if (raw === undefined || raw === null || raw === '') return null;

  const values = String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const n = Number(part);
      if (!Number.isInteger(n) || n <= 0) {
        throw new UsageError(`invalid --connections value: "${part}" (expected a positive integer)`, {
          code: 'E_INVALID_CONNECTIONS',
          fix: 'Pass a comma-separated list of positive integers, e.g. --connections 64,256.',
        });
      }
      return n;
    });

  if (values.length === 0) {
    throw new UsageError(`invalid --connections value: "${raw}" (expected at least one positive integer)`, {
      code: 'E_INVALID_CONNECTIONS',
      fix: 'Pass a comma-separated list of positive integers, e.g. --connections 64,256.',
    });
  }

  return [...new Set(values)].sort((a, b) => a - b);
}

export function parseDurationOverride({ duration } = {}) {
  if (duration === undefined || duration === null || duration === '') return null;
  return validateDriverDuration(normalizeDurationArg(duration), { flag: 'duration', shown: String(duration) });
}

export function parseRateOverride(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = String(raw);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new UsageError(`invalid --rate value: "${value}" (expected a positive integer)`, {
      code: 'E_INVALID_RATE',
      fix: 'Pass the offered load in requests per second, e.g. --rate 5000.',
    });
  }
  return Number(value);
}

export function parseRunsOverride(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = String(raw);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new UsageError(`invalid --runs value: "${value}" (expected a positive integer)`, {
      code: 'E_INVALID_RUNS',
      fix: 'Pass a positive integer, e.g. --runs 3.',
    });
  }
  return Number(value);
}

export function resolveToolName(requested, detectDefault) {
  if (requested === undefined || requested === null || requested === '') return detectDefault();
  const known = driverIds();
  if (!known.includes(requested)) {
    throw new UsageError(`unknown --tool "${requested}" (expected one of: ${known.join(', ')})`, {
      code: 'E_UNKNOWN_TOOL',
      fix: `Use one of: ${known.join(', ')}.`,
    });
  }
  return requested;
}
