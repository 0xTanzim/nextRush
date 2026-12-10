import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
  'nextrush.benchmark.v1',
  'nextrush.benchmark-diff.v1',
  'nextrush.benchmark-matrix.v1',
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

function lookupOfflineErrorCode(id: string, cwd: string): Record<string, unknown> | undefined {
  const candidates = [
    join(cwd, 'node_modules', 'nextrush', 'errors.json'),
    join(cwd, 'packages', 'nextrush', 'errors.json'),
  ];
  const upper = id.toUpperCase();
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        entries?: readonly Record<string, unknown>[];
        errors?: readonly Record<string, unknown>[];
      };
      const list = parsed.entries ?? parsed.errors;
      const match = list?.find(
        (e) => typeof e.code === 'string' && e.code.toUpperCase() === upper,
      );
      if (match !== undefined) return { kind: 'error', source: file, ...match };
    } catch {
      continue;
    }
  }
  return undefined;
}

function lookupOfflineLlmsTopic(topic: string, cwd: string): Record<string, unknown> | undefined {
  const candidates = [
    join(cwd, 'node_modules', 'nextrush', 'llms.txt'),
    join(cwd, 'packages', 'nextrush', 'llms.txt'),
  ];
  const needle = topic.toLowerCase();
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, 'utf8').split('\n');
      const hits = lines.filter((l) => l.toLowerCase().includes(needle)).slice(0, 20);
      if (hits.length > 0) return { kind: 'topic', topic, source: file, matches: hits };
    } catch {
      continue;
    }
  }
  return undefined;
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
  if (found !== undefined) return succeed('docs', found);

  const errEntry = lookupOfflineErrorCode(id, cwd);
  if (errEntry !== undefined) return succeed('docs', errEntry);

  const topicEntry = lookupOfflineLlmsTopic(id, cwd);
  if (topicEntry !== undefined) return succeed('docs', topicEntry);

  const error: CliErrorEnvelope = cliError('NR_CAPABILITY_NOT_FOUND', `No capability, error code, or topic named "${id}"`, {
    status: 404,
    fix: 'Run: nextrush docs (no id) to list capability ids, or pass an NR_* error code.',
  });
  return fail('docs', error);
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
