import { formatToken, type CompiledContainer, type ModuleVisibilityNode } from '@nextrush/di';
import type {
  ApplicationGraph,
  ApplicationInspection,
  InspectionCheck,
  ModuleInspection,
  RouteInspection,
} from './types.js';

function collectModuleNodes(roots: readonly ModuleVisibilityNode[]): ModuleVisibilityNode[] {
  const seen = new Set<ModuleVisibilityNode>();
  const ordered: ModuleVisibilityNode[] = [];
  const visit = (node: ModuleVisibilityNode): void => {
    if (seen.has(node)) return;
    seen.add(node);
    ordered.push(node);
    for (const imp of node.imports ?? []) {
      visit(imp);
    }
  };
  for (const r of roots) visit(r);
  return ordered;
}

export function buildApplicationInspection(
  graph: ApplicationGraph,
  compiled: CompiledContainer,
  moduleNodes: readonly ModuleVisibilityNode[],
  lifecycleWiredToApp: boolean,
): ApplicationInspection {
  const containerInfo = compiled.inspect();
  const orderedNodes = collectModuleNodes(moduleNodes);

  const exportedTokens = new Set<string>();
  const controllerTokens = new Set<string>();
  const modules: ModuleInspection[] = orderedNodes.map((n) => {
    const exports = (n.exports ?? []).map(formatToken);
    const providers = (n.providers ?? []).map(formatToken);
    const controllers = (n.controllers ?? []).map(formatToken);
    for (const e of exports) exportedTokens.add(e);
    for (const c of controllers) controllerTokens.add(c);
    return Object.freeze({
      name: n.name,
      global: Boolean(n.global),
      imports: Object.freeze((n.imports ?? []).map((i) => i.name)),
      providers: Object.freeze(providers),
      exports: Object.freeze(exports),
      controllers: Object.freeze(controllers),
    });
  });

  const routes: RouteInspection[] = graph.routes.map((r) => {
    controllerTokens.add(r.controllerName);
    return Object.freeze({
      method: r.method,
      path: r.path,
      controller: r.controllerName,
      handler: r.handlerName,
      ...(r.moduleName !== undefined ? { module: r.moduleName } : {}),
      effectiveScope: r.effectiveScope,
      allocationPlan: r.allocationPlan,
      localSlotCount: r.localSlotCount,
      hasRequestDisposers: r.hasRequestDisposers,
      guardCount: r.guardCount,
      interceptorCount: r.interceptorCount,
      filterCount: r.filterCount,
      hasValidation: r.hasValidation,
      metadataKeys: r.metadataKeys ?? Object.freeze([]),
    });
  });

  const referenced = new Set<string>(controllerTokens);
  for (const e of exportedTokens) referenced.add(e);
  for (const p of containerInfo.providers) {
    for (const dep of p.dependencies) referenced.add(dep);
  }

  const checks: InspectionCheck[] = [];

  for (const p of containerInfo.providers) {
    if (p.bubbled) {
      checks.push(
        Object.freeze({
          id: 'NR_CHECK_SCOPE_BUBBLED',
          code: 'NR_CHECK_SCOPE_BUBBLED',
          severity: 'warning' as const,
          target: p.token,
          message: `Singleton provider ${p.token} silently bubbled to "request" scope via ${p.bubbledFrom ?? 'a request-scoped dependency'}.`,
          fix: `Either pass { strictScopes: 'error' } to fail fast, or move ambient request state (traceId/tenantId) to @nextrush/cls to keep ${p.token} singleton.`,
          retryable: false,
          state: 'declared' as const,
        }),
      );
    }
    if (!referenced.has(p.token) && !p.hasInit && !p.hasShutdown) {
      checks.push(
        Object.freeze({
          id: 'NR_CHECK_UNUSED_PROVIDER',
          code: 'NR_CHECK_UNUSED_PROVIDER',
          severity: 'info' as const,
          target: p.token,
          message: `Provider ${p.token} is registered but never injected by any controller, provider, or exported module.`,
          fix: `Remove ${p.token} from providers if unused, or export it from its module if consumed externally.`,
          retryable: false,
          state: 'declared' as const,
        }),
      );
    }
  }

  for (const r of routes) {
    if (r.allocationPlan === 'full') {
      checks.push(
        Object.freeze({
          id: 'NR_CHECK_FULL_PLAN_FALLBACK',
          code: 'NR_CHECK_FULL_PLAN_FALLBACK',
          severity: 'warning' as const,
          target: `${r.method} ${r.path}`,
          message: `Route ${r.method} ${r.path} fell back to the "full" slot allocation plan (${String(r.localSlotCount)} slots) because a dependency injects CONTAINER dynamically.`,
          fix: 'Replace dynamic CONTAINER.resolve() lookups with explicit static inject tokens so the compiler can select "tree" (0 slots) or "compact" plans.',
          retryable: false,
          state: 'declared' as const,
        }),
      );
    }
  }

  if (containerInfo.hasLifecycleHooks && !lifecycleWiredToApp) {
    checks.push(
      Object.freeze({
        id: 'NR_CHECK_UNWIRED_LIFECYCLE',
        code: 'NR_CHECK_UNWIRED_LIFECYCLE',
        severity: 'warning' as const,
        target: 'Application',
        message: 'One or more singletons implement OnInit/OnShutdown, but the target app does not expose extend() or onClose().',
        fix: 'Call await reg.init() before serving traffic and await reg.shutdown() during teardown, or pass a NextRush Application instance.',
        retryable: false,
        state: 'declared' as const,
      }),
    );
  }

  return Object.freeze({
    requestSlotCount: containerInfo.requestSlotCount,
    hasLifecycleHooks: containerInfo.hasLifecycleHooks,
    hasRequestDisposers: containerInfo.hasRequestDisposers,
    modules: Object.freeze(modules),
    providers: containerInfo.providers,
    routes: Object.freeze(routes),
    checks: Object.freeze(checks),
  });
}

export function formatInspectionText(inspection: ApplicationInspection): string {
  const lines: string[] = [];
  lines.push('NextRush Application Inspection');
  lines.push(
    `  Modules: ${String(inspection.modules.length)} | Providers: ${String(inspection.providers.length)} | Routes: ${String(inspection.routes.length)} | Request Slots: ${String(inspection.requestSlotCount)}`,
  );

  if (inspection.modules.length > 0) {
    lines.push('');
    lines.push('Modules:');
    for (const m of inspection.modules) {
      const tag = m.global ? ' [global]' : '';
      const imps = m.imports.length > 0 ? ` imports=[${m.imports.join(', ')}]` : '';
      const exps = m.exports.length > 0 ? ` exports=[${m.exports.join(', ')}]` : '';
      lines.push(`  - ${m.name}${tag}${imps}${exps}`);
    }
  }

  if (inspection.routes.length > 0) {
    lines.push('');
    lines.push('Routes:');
    for (const r of inspection.routes) {
      const mod = r.module ? ` (${r.module})` : '';
      lines.push(
        `  - ${r.method.padEnd(6)} ${r.path} -> ${r.controller}.${r.handler}${mod} [plan=${r.allocationPlan}, slots=${String(r.localSlotCount)}, scope=${r.effectiveScope}]`,
      );
    }
  }

  if (inspection.checks.length > 0) {
    lines.push('');
    lines.push(`System Checks (${String(inspection.checks.length)}):`);
    for (const c of inspection.checks) {
      lines.push(`  [${c.severity.toUpperCase()}] ${c.id} (${c.target}): ${c.message}`);
      lines.push(`    Fix: ${c.fix}`);
    }
  } else {
    lines.push('');
    lines.push('System Checks: 0 issues found.');
  }

  return lines.join('\n');
}

function sanitizeMermaidId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_]/g, '_');
}

export function formatInspectionMermaid(inspection: ApplicationInspection): string {
  const lines: string[] = ['flowchart TD'];
  for (const m of inspection.modules) {
    const id = `M_${sanitizeMermaidId(m.name)}`;
    const label = m.global ? `${m.name} (global)` : m.name;
    lines.push(`  ${id}["${label}"]`);
    for (const imp of m.imports) {
      lines.push(`  ${id} --> M_${sanitizeMermaidId(imp)}`);
    }
    for (const ctrl of m.controllers) {
      const cid = `C_${sanitizeMermaidId(ctrl)}`;
      lines.push(`  ${cid}["${ctrl}"]`);
      lines.push(`  ${id} --> ${cid}`);
    }
  }
  for (const r of inspection.routes) {
    const cid = `C_${sanitizeMermaidId(r.controller)}`;
    const rid = `R_${sanitizeMermaidId(`${r.method}_${r.path}`)}`;
    lines.push(`  ${rid}["${r.method} ${r.path} (${r.allocationPlan}/${String(r.localSlotCount)})"]`);
    lines.push(`  ${cid} --> ${rid}`);
  }
  return lines.join('\n');
}
