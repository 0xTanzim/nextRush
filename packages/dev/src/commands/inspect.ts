import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadAppEntry } from '../app-entry/load-app-entry.js';
import { exitProcess } from '../runtime/index.js';
import { error } from '../utils/logger.js';

export interface InspectCliOptions {
  readonly entry?: string;
  readonly json: boolean;
  readonly mermaid: boolean;
  readonly check: boolean;
  readonly strict: boolean;
}

export function parseInspectArgs(args: readonly string[]): InspectCliOptions {
  let entry: string | undefined;
  let json = false;
  let mermaid = false;
  let check = false;
  let strict = false;

  for (const arg of args) {
    if (arg === '--json') json = true;
    else if (arg === '--mermaid') mermaid = true;
    else if (arg === '--check') check = true;
    else if (arg === '--strict') {
      check = true;
      strict = true;
    } else if (!arg.startsWith('-')) {
      entry = arg;
    }
  }
  return { entry, json, mermaid, check, strict };
}

interface InspectionPayload {
  readonly requestSlotCount: number;
  readonly modules: readonly {
    readonly name: string;
    readonly global: boolean;
    readonly imports: readonly string[];
    readonly exports: readonly string[];
    readonly controllers: readonly string[];
  }[];
  readonly providers: readonly unknown[];
  readonly routes: readonly {
    readonly method: string;
    readonly path: string;
    readonly controller: string;
    readonly handler: string;
    readonly module?: string;
    readonly effectiveScope: string;
    readonly allocationPlan: string;
    readonly localSlotCount: number;
  }[];
  readonly checks: readonly {
    readonly id: string;
    readonly severity: string;
    readonly target: string;
    readonly message: string;
    readonly fix: string;
  }[];
}

interface InspectableLike {
  inspect(): InspectionPayload;
  shutdown?: () => Promise<unknown>;
}

function isInspectable(val: unknown): val is InspectableLike {
  return (
    typeof val === 'object' &&
    val !== null &&
    'inspect' in val &&
    typeof (val as { inspect?: unknown }).inspect === 'function'
  );
}

async function resolveFromEntryOrSelf<T>(absPath: string, pkg: string): Promise<T> {
  try {
    const resolved = import.meta.resolve(pkg, pathToFileURL(absPath).href);
    return (await import(resolved)) as T;
  } catch {
    return (await import(pkg)) as T;
  }
}

async function tryBootstrapModuleClass(
  absPath: string,
  candidate: unknown,
): Promise<InspectableLike | undefined> {
  if (typeof candidate !== 'function') return undefined;
  const classPkg = await resolveFromEntryOrSelf<{
    getModuleMetadata?: (target: object) => unknown;
    registerModuleAsync?: (app: unknown, mod: unknown) => Promise<InspectableLike>;
  }>(absPath, '@nextrush/class');
  if (!classPkg.getModuleMetadata?.(candidate) || typeof classPkg.registerModuleAsync !== 'function') {
    return undefined;
  }
  let app: unknown;
  try {
    const nextrushPkg = await resolveFromEntryOrSelf<{ createApp: () => unknown }>(
      absPath,
      'nextrush',
    );
    app = nextrushPkg.createApp();
  } catch {
    try {
      const [corePkg, routerPkg] = await Promise.all([
        resolveFromEntryOrSelf<{ createApp: (opts?: { router?: unknown }) => unknown }>(
          absPath,
          '@nextrush/core',
        ),
        resolveFromEntryOrSelf<{ createRouter: () => unknown }>(absPath, '@nextrush/router'),
      ]);
      app = corePkg.createApp({ router: routerPkg.createRouter() });
    } catch {
      app = { route() { return undefined; } };
    }
  }
  return await classPkg.registerModuleAsync(app, candidate);
}

function renderText(inspection: InspectionPayload): string {
  const lines: string[] = [
    'NextRush Application Inspection',
    `  Modules: ${String(inspection.modules.length)} | Providers: ${String(inspection.providers.length)} | Routes: ${String(inspection.routes.length)} | Request Slots: ${String(inspection.requestSlotCount)}`,
  ];
  if (inspection.modules.length > 0) {
    lines.push('', 'Modules:');
    for (const m of inspection.modules) {
      const tag = m.global ? ' [global]' : '';
      const imps = m.imports.length > 0 ? ` imports=[${m.imports.join(', ')}]` : '';
      const exps = m.exports.length > 0 ? ` exports=[${m.exports.join(', ')}]` : '';
      lines.push(`  - ${m.name}${tag}${imps}${exps}`);
    }
  }
  if (inspection.routes.length > 0) {
    lines.push('', 'Routes:');
    for (const r of inspection.routes) {
      const mod = r.module ? ` (${r.module})` : '';
      lines.push(
        `  - ${r.method.padEnd(6)} ${r.path} -> ${r.controller}.${r.handler}${mod} [plan=${r.allocationPlan}, slots=${String(r.localSlotCount)}, scope=${r.effectiveScope}]`,
      );
    }
  }
  if (inspection.checks.length > 0) {
    lines.push('', `System Checks (${String(inspection.checks.length)}):`);
    for (const c of inspection.checks) {
      lines.push(`  [${c.severity.toUpperCase()}] ${c.id} (${c.target}): ${c.message}`);
      lines.push(`    Fix: ${c.fix}`);
    }
  } else {
    lines.push('', 'System Checks: 0 issues found.');
  }
  return lines.join('\n');
}

function renderMermaid(inspection: InspectionPayload): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');
  const lines = ['flowchart TD'];
  for (const m of inspection.modules) {
    const id = `M_${safe(m.name)}`;
    lines.push(`  ${id}["${m.global ? `${m.name} (global)` : m.name}"]`);
    for (const imp of m.imports) lines.push(`  ${id} --> M_${safe(imp)}`);
    for (const ctrl of m.controllers) {
      const cid = `C_${safe(ctrl)}`;
      lines.push(`  ${cid}["${ctrl}"]`, `  ${id} --> ${cid}`);
    }
  }
  for (const r of inspection.routes) {
    const rid = `R_${safe(`${r.method}_${r.path}`)}`;
    lines.push(
      `  ${rid}["${r.method} ${r.path} (${r.allocationPlan}/${String(r.localSlotCount)})"]`,
      `  C_${safe(r.controller)} --> ${rid}`,
    );
  }
  return lines.join('\n');
}

export async function runInspect(
  options: InspectCliOptions,
  write: (text: string) => void = (t) => {
    console.log(t);
  },
): Promise<number> {
  const entryPath = options.entry ?? 'src/index.ts';
  const absPath = resolve(process.cwd(), entryPath);
  const loaded = await loadAppEntry(absPath);
  const mod = loaded.exports;

  let target: unknown =
    loaded.captured ?? mod.registered ?? mod.registeredApp ?? mod.app ?? mod.default ?? mod.AppModule;
  let bootstrapped: InspectableLike | undefined;

  if (typeof target === 'function') {
    bootstrapped = await tryBootstrapModuleClass(absPath, target);
    if (bootstrapped) {
      target = bootstrapped;
    } else if (target.length === 0) {
      target = await (target as () => unknown)();
    }
  }

  try {
    if (!isInspectable(target)) {
      throw new Error(
        `Entry "${entryPath}" must export a @Module class, a RegisteredApplication (with .inspect()), or a zero-arg factory returning one.`,
      );
    }

    const inspection = target.inspect();
    if (options.json) {
      write(JSON.stringify(inspection, null, 2));
    } else if (options.mermaid) {
      write(renderMermaid(inspection));
    } else {
      write(renderText(inspection));
    }

    if (options.strict) {
      return inspection.checks.some((c) => c.severity === 'warning') ? 1 : 0;
    }
    return 0;
  } finally {
    await bootstrapped?.shutdown?.();
  }
}

export async function inspectCli(args: readonly string[]): Promise<void> {
  const opts = parseInspectArgs(args);
  try {
    const code = await runInspect(opts);
    if (code !== 0) exitProcess(code);
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    exitProcess(1);
  }
}

export function inspectHelp(): void {
  console.log(`
NextRush Inspect — Boot-time DI, Route Allocation Plan & System Checks

Usage:
  nextrush inspect [entry] [options]

Options:
  --json      Output machine-readable JSON (AX-first)
  --mermaid   Output Mermaid flowchart diagram
  --check     Run Django-style boot system checks
  --strict    Exit with code 1 if any warning checks are found (CI gate)
  -h, --help  Show this help message
`);
}
