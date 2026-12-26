import type { StageIR, TelemetryObserver } from '@nextrush/types';
import { assertIrSchema } from './ir-schema';
import { failIrInv, readOwnProp, readSafeMeta, type PlanBuilder, type PlanObserver } from './plan-builder';

function safeTrace(c: { readonly metadata?: unknown }, label: string): unknown {
  const m = readSafeMeta(c, label);
  if (m === undefined) return undefined;
  if (m === null || typeof m !== 'object') failIrInv(8);
  return readOwnProp(m, 'trace');
}

function syncGlobal(b: PlanBuilder, t: 'rootPre' | 'post' | 'fallback' | { readonly guardSegment: number }, prev: readonly StageIR[], next: readonly StageIR[]): void {
  if (next.length < prev.length) failIrInv(8);
  for (let i = 0; i < prev.length; i++) if (next[i]!.fn !== prev[i]!.fn) b.observeStage(t, i, () => next[i]!.fn);
  for (let i = prev.length; i < next.length; i++) b.addGlobalStage(t, next[i]!);
}

export const telemetryPlanObserver: PlanObserver = {
  name: 'telemetry',
  order: 100,
  observe(b, ctx) {
    const obs = (ctx.app as { readonly _telemetryObserver?: TelemetryObserver })._telemetryObserver;
    if (obs === undefined) return;
    const observePlan = (obs as { readonly observePlan?: (builder: PlanBuilder, context: typeof ctx) => void }).observePlan;
    if (typeof observePlan === 'function') {
      observePlan.call(obs, b, ctx);
      return;
    }
    if (typeof obs.irPass !== 'function') return;

    const prevRoutes = b.routes.slice(), ps = b.stackStages;
    const prevGuard = ps.guardPreStages.map((s) => s.slice());
    const prevRoot = ps.rootPreStages.slice(), prevPost = ps.postStages.slice(), prevFb = ps.fallbackStages.slice();
    const res = obs.irPass(
      { irSchemaVersion: b.irSchemaVersion, routes: prevRoutes, fallbackStages: prevFb, hasTelemetry: b.hasTelemetry, isProduction: b.isProduction, strict: b.strict, caseSensitive: b.caseSensitive },
      obs,
      { guardPreStages: prevGuard, rootPreStages: prevRoot, postStages: prevPost, fallbackStages: prevFb }
    );
    assertIrSchema(res.ir);
    if (res.ir.isProduction !== b.isProduction || res.ir.strict !== b.strict || res.ir.caseSensitive !== b.caseSensitive) failIrInv(8);
    if (res.envelopeHooks !== undefined) b.setEnvelopeHooks(res.envelopeHooks);
    if (res.ir.hasTelemetry) b.setHasTelemetry(true);

    const ns = res.stackStages;
    const preLists: { t: 'rootPre' | { readonly guardSegment: number }; l: readonly StageIR[] }[] = [
      ...prevGuard.map((l, g) => ({ t: { guardSegment: g } as const, l })),
      { t: 'rootPre', l: prevRoot },
    ];
    if (ns !== undefined) {
      if (ns.guardPreStages.length !== prevGuard.length) failIrInv(8);
      for (let g = 0; g < prevGuard.length; g++) syncGlobal(b, { guardSegment: g }, prevGuard[g]!, ns.guardPreStages[g]!);
      syncGlobal(b, 'rootPre', prevRoot, ns.rootPreStages);
      syncGlobal(b, 'post', prevPost, ns.postStages);
      syncGlobal(b, 'fallback', prevFb, ns.fallbackStages);
    } else syncGlobal(b, 'fallback', prevFb, res.ir.fallbackStages);

    if (res.ir.routes.length !== prevRoutes.length) failIrInv(8);
    const wrapped = new Set<number>();
    for (let ri = 0; ri < prevRoutes.length; ri++) {
      const p = prevRoutes[ri]!, n = res.ir.routes[ri]!;
      if (n.id !== p.id || n.method !== p.method || n.pattern !== p.pattern || n.stages.length !== p.stages.length) failIrInv(8);
      const label = `${n.method} ${n.pattern}`;
      if (safeTrace(n, label) === false && safeTrace(p, label) !== false) b.setRouteTraceDisabled(ri);
      if (n.caps !== p.caps) b.setRouteCaps(ri, n.caps);
      if (n.executionTier !== p.executionTier) b.setRouteExecutionTier(ri, n.executionTier);
      const preLen = b.getRoutePreStageCount(ri);
      for (let si = 0; si < p.stages.length; si++) {
        const fn = n.stages[si]!.fn;
        if (fn === p.stages[si]!.fn) continue;
        const oid = si < preLen && ns === undefined ? b.getOriginStageId(ri, si) : -1;
        b.observeStage(ri, si, () => fn);
        if (oid === -1 || wrapped.has(oid)) continue;
        for (const { t, l } of preLists) {
          for (let gi = 0; gi < l.length; gi++) if (b.getOriginStageId(t, gi) === oid) { b.observeStage(t, gi, () => fn); wrapped.add(oid); }
        }
      }
    }
  },
};

export const DEFAULT_PLAN_OBSERVERS: readonly PlanObserver[] = [telemetryPlanObserver];
