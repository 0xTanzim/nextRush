import { resolve } from 'node:path';
import { cliError, toCliErrorEnvelope } from '../output/cli-output.js';
import { projectEntry } from './app-ax.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isCliError, loadAxTarget, resolveDefaultEntry } from './ax-target.js';
import { InspectTargetError, runInspect } from './inspect.js';

function hasWarningCheck(inspection: unknown): boolean {
  if (typeof inspection !== 'object' || inspection === null || !('checks' in inspection)) return false;
  if (!Array.isArray(inspection.checks)) return false;
  return inspection.checks.some(
    (check: unknown) => typeof check === 'object' && check !== null && 'severity' in check && check.severity === 'warning',
  );
}

export async function inspectEntry(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const entry = args.entry ?? resolveDefaultEntry(cwd);
  const absEntry = resolve(cwd, entry);
  if (args.mermaid && !args.ir) return inspectModuleEntry(absEntry, args);

  const target = await loadAxTarget(entry, cwd);
  if (isCliError(target)) {
    return target.code === 'NR_ENTRY_NOT_APPLICATION' && !args.ir ? inspectModuleEntry(absEntry, args) : fail('inspect', target);
  }
  try {
    if (target.inspectable !== undefined && !args.ir) {
      const inspection = target.inspectable.inspect();
      return succeed('inspect', inspection, args.strict && hasWarningCheck(inspection) ? 1 : 0);
    }
    return await projectEntry('inspect', target, args);
  } finally {
    await target.dispose();
  }
}

async function inspectModuleEntry(absEntry: string, args: AxArgs): Promise<AxOutcome> {
  const lines: string[] = [];
  try {
    const code = await runInspect(
      {
        entry: absEntry,
        json: !args.mermaid || args.ir,
        mermaid: args.mermaid && !args.ir,
        check: args.strict,
        strict: args.strict,
      },
      (text) => {
        lines.push(text);
      },
    );
    const text = lines.join('\n');
    const data: unknown =
      args.mermaid && !args.ir ? { format: 'mermaid', diagram: text } : JSON.parse(text);
    return succeed('inspect', data, code === 0 ? 0 : 1);
  } catch (err) {
    if (err instanceof InspectTargetError) {
      return fail('inspect', cliError('NR_ENTRY_NOT_APPLICATION', err.message, {
        status: 422,
        fix: 'Export a functional app (createApp), a @Module class, or a zero-arg factory returning one.',
      }));
    }
    const message = toCliErrorEnvelope(err).message;
    return fail('inspect', cliError('NR_ENTRY_LOAD_FAILED', message, {
      status: 500,
      fix: 'Fix the import or bootstrap error in the entry, then re-run inspect.',
    }));
  }
}
