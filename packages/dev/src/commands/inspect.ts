import { resolve } from 'node:path';
import { bootstrapModuleClass, type BootstrappedModule } from '../app-entry/bootstrap-module.js';
import { loadAppEntry } from '../app-entry/load-app-entry.js';
import { captureStdoutLines } from '../output/stdout-capture.js';

export class InspectTargetError extends Error {}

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
  let bootstrapped: BootstrappedModule | undefined;

  if (!isInspectable(target)) {
    const candidates = [target, ...Object.values(mod)].filter((v) => v !== undefined);
    const resolved = await captureStdoutLines(async () => {
      for (const candidate of candidates) {
        if (isInspectable(candidate)) return { target: candidate, bootstrapped: undefined };
      }
      for (const candidate of candidates) {
        if (typeof candidate !== 'function') continue;
        const booted = await bootstrapModuleClass(absPath, candidate);
        if (booted !== undefined) return { target: booted.registered, bootstrapped: booted };
        if (candidate.length === 0 && !/^class[\s{]/.test(Function.prototype.toString.call(candidate))) {
          const made: unknown = await (candidate as () => unknown)();
          if (isInspectable(made)) return { target: made, bootstrapped: undefined };
        }
      }
      return { target: undefined, bootstrapped: undefined };
    });
    target = resolved.value.target;
    bootstrapped = resolved.value.bootstrapped;
  }

  try {
    if (!isInspectable(target)) {
      throw new InspectTargetError(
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
    const shutdownTarget = bootstrapped ? () => bootstrapped.shutdown() : isInspectable(target) ? target.shutdown?.bind(target) : undefined;
    if (shutdownTarget !== undefined) {
      await captureStdoutLines(() => shutdownTarget());
    }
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
  --check     Accepted for compatibility; boot checks always run
  --ir        Force the compiler IR projection instead of module inspect()
  --strict    Exit with code 1 if any warning checks are found (CI gate)
  --plain     Human-readable text instead of the JSON envelope
  -h, --help  Show this help message
`);
}
