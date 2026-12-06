import { UsageError, parseArgs, unknownNameMessage } from '../../lib/args.js';

export const STAGES = ['all', 'bundle', 'cold', 'inproc', 'wire', 'probe', 'bookkeeping', 'hygiene', 'edge', 'profile'];
export const RUNTIMES = ['bun', 'node', 'deno'];

const FLAGS = { values: ['rt', 'entry'], booleans: ['built'] };

/** Split argv into stage names and flags, rejecting anything unknown. Throws UsageError. */
export function parseCheckArgv(argv) {
  const stages = [];
  const flagTokens = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      stages.push(token);
      continue;
    }
    flagTokens.push(token);
    const name = token.slice(2).split('=')[0];
    if (FLAGS.values.includes(name) && !token.includes('=') && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
      flagTokens.push(argv[++i]);
    }
  }

  const flags = parseArgs(flagTokens, FLAGS);

  for (const stage of stages) {
    if (!STAGES.includes(stage)) throw new UsageError(unknownNameMessage('stage', stage, STAGES));
  }

  const rt = flags.rt ?? 'bun';
  if (!RUNTIMES.includes(rt)) throw new UsageError(unknownNameMessage('runtime', rt, RUNTIMES, '--rt '));

  if (flags.entry !== undefined && !stages.includes('profile')) {
    throw new UsageError('--entry only applies to the profile stage (check.mjs profile --entry <name>)');
  }

  return { stages, rt, built: flags.built === true, entry: flags.entry };
}
