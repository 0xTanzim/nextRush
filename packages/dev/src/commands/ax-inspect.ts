import { resolve } from 'node:path';
import { cliError } from '../output/cli-output.js';
import { projectEntry } from './app-ax.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { DEFAULT_ENTRY, isCliError, loadAxTarget } from './ax-target.js';
import { InspectTargetError, runInspect } from './inspect.js';

export async function inspectEntry(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const entry = args.entry ?? DEFAULT_ENTRY;
  const absEntry = resolve(cwd, entry);
  if (args.mermaid) return inspectModuleEntry(absEntry, args);

  const target = await loadAxTarget(entry, cwd);
  if (isCliError(target)) {
    return target.code === 'NR_ENTRY_NOT_APPLICATION' ? inspectModuleEntry(absEntry, args) : fail('inspect', target);
  }
  if (target.origin === 'module' || target.origin === 'registered') {
    await target.dispose();
    return inspectModuleEntry(absEntry, args);
  }
  try {
    return await projectEntry('inspect', target, args);
  } finally {
    await target.dispose();
  }
}

async function inspectModuleEntry(absEntry: string, args: AxArgs): Promise<AxOutcome> {
  const lines: string[] = [];
  try {
    const code = await runInspect(
      { entry: absEntry, json: !args.mermaid, mermaid: args.mermaid, check: args.strict, strict: args.strict },
      (text) => {
        lines.push(text);
      },
    );
    const text = lines.join('\n');
    const data: unknown = args.mermaid ? { format: 'mermaid', diagram: text } : JSON.parse(text);
    return succeed('inspect', data, code === 0 ? 0 : 1);
  } catch (err) {
    if (err instanceof InspectTargetError) {
      return fail('inspect', cliError('NR_ENTRY_NOT_APPLICATION', err.message, {
        status: 422,
        fix: 'Export a functional app (createApp), a @Module class, or a zero-arg factory returning one.',
      }));
    }
    const message = err instanceof Error ? err.message : String(err);
    return fail('inspect', cliError('NR_ENTRY_LOAD_FAILED', message, {
      status: 500,
      fix: 'Fix the import or bootstrap error in the entry, then re-run inspect.',
    }));
  }
}
