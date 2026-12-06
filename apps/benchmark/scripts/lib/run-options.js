import { normalizeDurationArg, validateDriverDuration } from './time.js';

const KNOWN_TOOLS = ['wrk', 'oha', 'k6', 'autocannon'];

export function parseConnectionsOverride(raw) {
  if (raw === undefined || raw === null || raw === '') return null;

  const values = String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const n = Number(part);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`invalid --connections value: "${part}" (expected a positive integer)`);
      }
      return n;
    });

  return [...new Set(values)].sort((a, b) => a - b);
}

export function getRequestedTool({ tool, tools } = {}) {
  return tool ?? tools;
}

export function parseDurationOverride({ duration, time } = {}) {
  const raw = time ?? duration;
  if (raw === undefined || raw === null || raw === '') return null;
  return validateDriverDuration(normalizeDurationArg(raw), { flag: 'duration', shown: String(raw) });
}

export function parseRunsOverride(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = String(raw);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`invalid --runs value: "${value}" (expected a positive integer)`);
  }
  return Number(value);
}

export function resolveToolName(requested, detectDefault) {
  if (requested === undefined || requested === null || requested === '') return detectDefault();
  if (!KNOWN_TOOLS.includes(requested)) {
    throw new Error(`unknown --tool "${requested}" (expected one of: ${KNOWN_TOOLS.join(', ')})`);
  }
  return requested;
}
