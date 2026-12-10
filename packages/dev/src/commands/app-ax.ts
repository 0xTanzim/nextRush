import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { parseAxArgs, type AxArgs } from './ax-args.js';
import { fail, render, succeed, type AxOutcome, type AxResult } from './ax-result.js';
import { isCliError, resolveDefaultEntry, withAxTarget, type AxTarget } from './ax-target.js';

export const ENTRY_COMMANDS = [
  'tree',
  'routes',
  'middleware',
  'explain',
  'context',
  'doctor',
  'inspect',
  'snapshot',
] as const;

export type EntryCommand = (typeof ENTRY_COMMANDS)[number];

export function isEntryCommand(value: string): value is EntryCommand {
  return (ENTRY_COMMANDS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function hasCheckSeverity(report: unknown, severity: 'error' | 'warning'): boolean {
  if (!isRecord(report) || !Array.isArray(report.checks)) return false;
  return report.checks.some((check: unknown) => isRecord(check) && check.severity === severity);
}

function routesOf(report: unknown): unknown {
  if (!isRecord(report)) return report;
  return { routes: report.routes, omitted: report.omitted };
}

function explainUsage(): CliErrorEnvelope {
  return cliError('CLI_USAGE', 'explain needs a method and a path', {
    status: 400,
    fix: 'Run: nextrush explain GET /users/42',
  });
}

function routeFilter(args: AxArgs): Record<string, unknown> | undefined {
  const opts: Record<string, unknown> = {};
  if (args.method !== undefined) opts.method = args.method;
  if (args.prefix !== undefined) opts.prefix = args.prefix;
  return Object.keys(opts).length > 0 ? opts : undefined;
}

export async function projectEntry(command: EntryCommand, target: AxTarget, args: AxArgs): Promise<AxOutcome> {
  const { app, ax } = target;
  switch (command) {
    case 'tree': {
      const opts = routeFilter(args);
      return succeed(command, opts ? ax.tree(app, opts) : ax.tree(app));
    }
    case 'routes': {
      const opts = routeFilter(args);
      return succeed(command, routesOf(opts ? ax.tree(app, opts) : ax.tree(app)));
    }
    case 'middleware': {
      const opts: Record<string, unknown> = {};
      if (args.category !== undefined) opts.category = args.category;
      if (args.state !== undefined) opts.state = args.state;
      return succeed(command, Object.keys(opts).length > 0 ? ax.middleware(app, opts) : ax.middleware(app));
    }
    case 'explain':
      return succeed(command, ax.explain(app, args.method, args.path));
    case 'context': {
      const opts: Record<string, unknown> = { ...(routeFilter(args) ?? {}) };
      if (args.maxRoutes !== undefined) opts.maxRoutes = args.maxRoutes;
      if (args.include !== undefined) opts.include = args.include;
      if (args.route !== undefined) opts.route = args.route;
      if (args.module !== undefined) opts.module = args.module;
      if (args.errorCode !== undefined) opts.errorCode = args.errorCode;
      if (args.maxTokens !== undefined) opts.maxTokens = args.maxTokens;
      return succeed(command, Object.keys(opts).length > 0 ? ax.context(app, opts) : ax.context(app));
    }
    case 'doctor': {
      const report = ax.doctor(app);
      return succeed(command, report, hasCheckSeverity(report, 'error') ? 1 : 0);
    }
    case 'inspect': {
      const opts: Record<string, unknown> = { ...(routeFilter(args) ?? {}) };
      if (args.include !== undefined) opts.include = args.include;
      const report = Object.keys(opts).length > 0 ? ax.inspect(app, opts) : ax.inspect(app);
      return succeed(command, report, args.strict && hasCheckSeverity(report, 'warning') ? 1 : 0);
    }
    case 'snapshot': {
      const snap = (await ax.snapshot(app, { probeGet: args.probeGet || args.jsonl })) as Record<string, unknown>;
      if (!args.jsonl) {
        return succeed(command, snap);
      }
      const steps: Record<string, unknown>[] = [];
      const probes = Array.isArray(snap.probes) ? (snap.probes as Record<string, unknown>[]) : [];
      for (const p of probes) {
        if (typeof p.path !== 'string' || typeof p.status !== 'number') continue;
        if (p.status >= 200 && p.status < 400) {
          steps.push({ method: 'GET', path: p.path, expect: { status: p.status } });
        } else if (p.status === 401 || p.status === 403) {
          steps.push({ method: 'GET', path: p.path, expect: { status: p.status } });
        }
      }
      const probe404Path = '/__nextrush_nonexistent_probe__';
      const probeTimeoutMs = args.timeoutMs ?? 3000;
      const probe404 = (await Promise.resolve(
        ax.trace(app, probe404Path, { method: 'GET', timeoutMs: probeTimeoutMs }),
      )) as Record<string, unknown>;
      if (probe404.status === 404) {
        steps.push({ method: 'GET', path: probe404Path, expect: { status: 404 } });
      }
      if (args.includeStubs && Array.isArray(snap.starterStubs)) {
        for (const stub of snap.starterStubs as Record<string, unknown>[]) {
          if (typeof stub.path !== 'string' || typeof stub.method !== 'string') continue;
          if (stub.path.includes(':') || stub.path.includes('*')) continue;
          steps.push({
            method: stub.method,
            path: stub.path,
            body: stub.body ?? {},
          });
        }
      }
      return succeed(command, { __rawJsonl: steps.map((s) => JSON.stringify(s)).join('\n') });
    }
  }
}

export async function executeEntryCommand(command: EntryCommand, args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (command === 'explain' && (args.method === undefined || args.path === undefined)) {
    return fail(command, explainUsage());
  }
  return withAxTarget(command, args.entry ?? resolveDefaultEntry(cwd), cwd, (target) => projectEntry(command, target, args));
}

export async function runAppAxCommand(command: EntryCommand, args: readonly string[], cwd: string): Promise<AxResult> {
  const parsed = parseAxArgs(args);
  if (isCliError(parsed)) return render(fail(command, parsed), false);
  return render(await executeEntryCommand(command, parsed, cwd), parsed.plain);
}
