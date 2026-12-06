import { UsageError } from './cli-error.js';
import { EXIT } from './exit-codes.js';
import { logError } from './logging.js';

export { UsageError };
export const USAGE_EXIT_CODE = EXIT.USAGE;
const MAX_SUGGESTION_DISTANCE = 2;

function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

export function suggestClosest(input, candidates) {
  let best = null;
  let bestDistance = MAX_SUGGESTION_DISTANCE + 1;
  for (const candidate of candidates) {
    const distance = editDistance(input, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export function unknownNameMessage(kind, name, candidates, prefix = '') {
  const suggestion = suggestClosest(name, candidates);
  const hint = suggestion ? ` (did you mean ${prefix}${suggestion}?)` : '';
  return `unknown ${kind} ${prefix}${name}${hint}. Valid: ${candidates.map((c) => `${prefix}${c}`).join(', ')}`;
}

function parseLenient(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;

    const assignment = arg.slice(2);
    const separator = assignment.indexOf('=');
    if (separator >= 0) {
      args[assignment.slice(0, separator)] = assignment.slice(separator + 1);
      continue;
    }

    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[assignment] = next;
      i++;
    } else {
      args[assignment] = true;
    }
  }
  return args;
}

function parseStrict(argv, { values = [], booleans = [] }) {
  const valueFlags = new Set(values);
  const booleanFlags = new Set(booleans);
  const known = [...valueFlags, ...booleanFlags];
  const args = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      throw new UsageError(`unexpected argument "${arg}"`, {
        code: 'E_UNEXPECTED_ARGUMENT',
        fix: 'Pass options as --name value or --name=value; run with --help for the list.',
      });
    }

    const assignment = arg.slice(2);
    const separator = assignment.indexOf('=');
    const name = separator >= 0 ? assignment.slice(0, separator) : assignment;
    const inlineValue = separator >= 0 ? assignment.slice(separator + 1) : undefined;

    if (booleanFlags.has(name)) {
      if (inlineValue !== undefined) {
        throw new UsageError(`--${name} is a switch and takes no value`, {
          code: 'E_SWITCH_TAKES_NO_VALUE',
          fix: `Use --${name} on its own.`,
        });
      }
      args[name] = true;
    } else if (valueFlags.has(name)) {
      const value = inlineValue ?? argv[i + 1];
      if (value === undefined || value === '' || (inlineValue === undefined && value.startsWith('--'))) {
        throw new UsageError(`--${name} requires a value`, {
          code: 'E_MISSING_VALUE',
          fix: `Use --${name} <value> or --${name}=<value>.`,
        });
      }
      args[name] = value;
      if (inlineValue === undefined) i++;
    } else {
      const suggestion = suggestClosest(name, known);
      throw new UsageError(unknownNameMessage('flag', name, known, '--'), {
        code: 'E_UNKNOWN_FLAG',
        fix: suggestion ? `Use --${suggestion}.` : 'Run with --help to list the valid flags.',
      });
    }
  }
  return args;
}

export function parseArgs(argv = process.argv.slice(2), spec) {
  return spec ? parseStrict(argv, spec) : parseLenient(argv);
}

export function parseArgsOrExit(spec, argv = process.argv.slice(2)) {
  try {
    return parseArgs(argv, spec);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    logError(error.message);
    process.exit(USAGE_EXIT_CODE);
  }
}
