import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { AX_COMMANDS } from './ax-catalog.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isCliError, loadAxTarget, loadCoreAx, resolveDefaultEntry, workspaceAnchor, type CoreAx } from './ax-target.js';

const EMITTED_SCHEMAS = [
  'nextrush.cli.v1',
  'nextrush.error.v1',
  'nextrush.project.v1',
  'nextrush.model.v1',
  'nextrush.explain.v1',
  'nextrush.capability.v1',
  'nextrush.trace.v1',
  'nextrush.batch.v1',
  'nextrush.doctor.v1',
  'nextrush.diff.v1',
  'nextrush.receipt.v1',
] as const;

interface Capability {
  readonly id: string;
  readonly [key: string]: unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isCapability(value: unknown): value is Capability {
  return isRecord(value) && typeof value.id === 'string';
}

function capabilitiesOf(ax: CoreAx): Capability[] {
  return Array.isArray(ax.CAPABILITIES) ? ax.CAPABILITIES.filter(isCapability) : [];
}

function routesOf(report: unknown): { readonly method: string; readonly path: string }[] {
  if (!isRecord(report) || !Array.isArray(report.routes)) return [];
  return report.routes.filter(
    (route: unknown): route is { method: string; path: string } =>
      isRecord(route) && typeof route.method === 'string' && typeof route.path === 'string',
  );
}

async function coreOrFail(command: string, cwd: string): Promise<CoreAx | AxOutcome> {
  const ax = await loadCoreAx(workspaceAnchor(cwd));
  if (isCliError(ax)) return fail(command, ax);
  return ax;
}

function isOutcome(value: CoreAx | AxOutcome): value is AxOutcome {
  return 'envelope' in value;
}

export async function runDocs(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const ax = await coreOrFail('docs', cwd);
  if (isOutcome(ax)) return ax;

  const capabilities = capabilitiesOf(ax);
  const id = args.positionals[0];
  if (id === undefined) {
    return succeed('docs', { capabilities: capabilities.map((c) => c.id) });
  }
  const found = capabilities.find((c) => c.id === id);
  if (found === undefined) {
    const error: CliErrorEnvelope = cliError('NR_CAPABILITY_NOT_FOUND', `No capability named "${id}"`, {
      status: 404,
      fix: 'Run: nextrush docs (no id) to list capability ids.',
    });
    return fail('docs', error);
  }
  return succeed('docs', found);
}

export function runSchema(): AxOutcome {
  return succeed('schema', { schemas: [...EMITTED_SCHEMAS] });
}

export async function runSearch(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const query = args.positionals[0] ?? args.path ?? args.method;
  if (query === undefined) {
    return fail(
      'search',
      cliError('CLI_USAGE', 'search needs a query', { status: 400, fix: 'Run: nextrush search health' }),
    );
  }
  const ax = await coreOrFail('search', cwd);
  if (isOutcome(ax)) return ax;

  const needle = query.toLowerCase();
  const matches: Record<string, unknown>[] = capabilitiesOf(ax)
    .filter((c) => {
      const desc = typeof c.description === 'string' ? c.description.toLowerCase() : '';
      return c.id.toLowerCase().includes(needle) || desc.includes(needle);
    })
    .map((c) => ({ kind: 'capability', id: c.id }));

  const defaultEntry = resolveDefaultEntry(cwd);
  const explicit = args.entry !== undefined;
  const searchRoutes = explicit || existsSync(resolve(cwd, defaultEntry));
  if (searchRoutes) {
    const target = await loadAxTarget(args.entry ?? defaultEntry, cwd);
    if (isCliError(target)) return fail('search', target);
    try {
      for (const route of routesOf(target.ax.tree(target.app))) {
        if (`${route.method} ${route.path}`.toLowerCase().includes(needle)) {
          matches.push({ kind: 'route', method: route.method, path: route.path });
        }
      }
    } finally {
      await target.dispose();
    }
  }

  return succeed('search', { query, routesSearched: searchRoutes, matches });
}

export function runAgentInit(args: AxArgs): AxOutcome {
  return succeed('agent-init', {
    entry: args.entry ?? resolveDefaultEntry(process.cwd()),
    commands: [...AX_COMMANDS],
    workflow: [
      'nextrush tree',
      'nextrush request /path --trace',
      'nextrush batch steps.json',
      'nextrush check --base HEAD',
    ],
    conventions: [
      'Every command prints nextrush.cli.v1 JSON; pass --plain for human text.',
      'Gate commands (diff, check) refuse with nextrush.error.v1 and exit 1.',
      'Diagnostic commands (doctor, batch, inspect --strict) report in data and exit 1 when unhealthy.',
    ],
  });
}
