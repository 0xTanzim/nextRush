import {
  CURRENT_IR_SCHEMA_VERSION,
  IR_COMPILER_VERSION,
  RouteCaps,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  ExecutionTier,
  HttpMethod,
  IrDiagnostic,
  ParamDescriptorIR,
  RouteAuthPolicy,
  SourceOrigin,
} from '@nextrush/types';
import type { Application } from '@nextrush/core';
import {
  projectAppWithRoutes,
  type SemanticStageProjection,
} from './semantic-projection';
import {
  computeRouteSemanticHash,
  hashPlanProjection,
  hashSemanticProjection,
} from './model-hash';

export type SkippedOptimizationCode =
  | 'NR_OPT_SKIP_ONION_STAGE'
  | 'NR_OPT_SKIP_TELEMETRY'
  | 'NR_OPT_SKIP_GLOBAL_FALLBACK'
  | 'NR_OPT_SKIP_CONSTRAINED_PARAM'
  | 'NR_OPT_SKIP_OPAQUE_STAGE';

export interface SkippedOptimization {
  readonly code: SkippedOptimizationCode;
  readonly stage?: string;
  readonly origin?: SourceOrigin;
  readonly risk: 'perf' | 'security';
  readonly fix: string;
}

export interface CompiledRouteDiagnostic {
  readonly id: number;
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly executionTier: ExecutionTier;
  readonly tierReason: string;
  readonly caps: number;
  readonly deoptReasons: readonly string[];
  readonly authPolicy?: RouteAuthPolicy;
  readonly params: readonly ParamDescriptorIR[];
  readonly allowHeader: string;
  readonly autoHead: boolean;
  readonly origin?: SourceOrigin;
  readonly routeSemanticHash: string;
  readonly stages: readonly SemanticStageProjection[];
  readonly skippedOptimizations: readonly SkippedOptimization[];
}

export interface CompiledIRDiagnostic {
  readonly schema: 'nextrush.compiler-report.v1';
  readonly irSchemaVersion: typeof CURRENT_IR_SCHEMA_VERSION;
  readonly compilerVersion: typeof IR_COMPILER_VERSION;
  readonly semanticHash: string;
  readonly planHash: string;
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly syncDispatchSafe: boolean;
  readonly routeCount: number;
  readonly diagnostics: readonly IrDiagnostic[];
  readonly routes: readonly CompiledRouteDiagnostic[];
}

function describeDeoptReasons(
  caps: number,
  executionTier: ExecutionTier,
  hasGlobalFallback: boolean
): string[] {
  const reasons: string[] = [];
  if ((caps & RouteCaps.HAS_ONION_WRAPPER) !== 0) {
    reasons.push('HAS_ONION_WRAPPER');
  }
  if ((caps & RouteCaps.HAS_TELEMETRY) !== 0) {
    reasons.push('HAS_TELEMETRY');
  }
  if (hasGlobalFallback) {
    reasons.push('HAS_GLOBAL_MIDDLEWARE');
  }
  if (executionTier === 'tier1-onion' && reasons.length === 0) {
    reasons.push('ONION_PIPELINE');
  }
  return reasons;
}

function describeTierReason(executionTier: ExecutionTier, reasons: readonly string[]): string {
  return reasons.length === 0
    ? `${executionTier} (no deopt reasons)`
    : `${executionTier} (${reasons.join(', ')})`;
}

function collectSkippedOptimizations(
  compiled: ReturnType<Application['compile']>,
  route: CompiledAppIR['routes'][number],
  stages: readonly SemanticStageProjection[],
): SkippedOptimization[] {
  const skipped: SkippedOptimization[] = [];
  for (let i = 0; i < stages.length; i++) {
    const projected = stages[i];
    const raw = route.stages[i];
    if (projected === undefined || raw === undefined) continue;
    if (raw.kind === StageKind.ONION) {
      skipped.push({
        code: 'NR_OPT_SKIP_ONION_STAGE',
        stage: raw.name,
        ...(projected.origin !== undefined ? { origin: projected.origin } : {}),
        risk: 'perf',
        fix: `Replace onion middleware "${raw.name}" with a BEFORE/POST/GUARD stage or remove await next() wrapping to restore route-first-lean/tier1-direct execution.`,
      });
    }
    if (raw.kind !== StageKind.HANDLER && (raw.effects ?? 0) === 0) {
      skipped.push({
        code: 'NR_OPT_SKIP_OPAQUE_STAGE',
        stage: raw.name,
        ...(projected.origin !== undefined ? { origin: projected.origin } : {}),
        risk: 'security',
        fix: `Tag stage "${raw.name}" with tagStageEffects(fn, StageEffects.<EFFECT>) so the compiler and security analyzer can verify it statically.`,
      });
    }
  }
  if ((route.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
    skipped.push({
      code: 'NR_OPT_SKIP_TELEMETRY',
      risk: 'perf',
      fix: 'Disable telemetry tracing on hot routes via { trace: false } if lean direct dispatch is required.',
    });
  }
  if (compiled.hasGlobalFallback) {
    skipped.push({
      code: 'NR_OPT_SKIP_GLOBAL_FALLBACK',
      risk: 'perf',
      fix: 'Scope middleware to routers or specific routes instead of global fallback middleware to enable syncDispatchSafe.',
    });
  }
  if (route.params.some((param) => param.constraint !== undefined)) {
    skipped.push({
      code: 'NR_OPT_SKIP_CONSTRAINED_PARAM',
      risk: 'perf',
      fix: 'Keep parameter constraints only where runtime validation at route-match time is required.',
    });
  }
  return skipped;
}

export function inspectCompiledIR(app: Application): CompiledIRDiagnostic {
  const compiled = app.compile();
  const ir: CompiledAppIR = compiled.ir;
  const { projection, routesByIndex } = projectAppWithRoutes(ir);
  const routes: CompiledRouteDiagnostic[] = ir.routes.map((r, index) => {
    const projected = routesByIndex[index]!;
    const deoptReasons = describeDeoptReasons(r.caps, r.executionTier, compiled.hasGlobalFallback);
    return {
      id: r.id,
      method: r.method,
      pattern: r.pattern,
      ...(projected.mountPrefix !== undefined ? { mountPrefix: projected.mountPrefix } : {}),
      executionTier: r.executionTier,
      tierReason: describeTierReason(r.executionTier, deoptReasons),
      caps: r.caps,
      deoptReasons,
      ...(projected.authPolicy !== undefined ? { authPolicy: projected.authPolicy } : {}),
      params: projected.params,
      allowHeader: r.allowHeader,
      autoHead: r.autoHead,
      ...(projected.origin !== undefined ? { origin: projected.origin } : {}),
      routeSemanticHash: computeRouteSemanticHash(projected),
      stages: projected.stages,
      skippedOptimizations: collectSkippedOptimizations(compiled, r, projected.stages),
    };
  });

  return {
    schema: 'nextrush.compiler-report.v1',
    irSchemaVersion: ir.irSchemaVersion,
    compilerVersion: IR_COMPILER_VERSION,
    semanticHash: hashSemanticProjection(projection),
    planHash: hashPlanProjection(projection),
    hasTelemetry: ir.hasTelemetry,
    isProduction: ir.isProduction,
    syncDispatchSafe: compiled.syncDispatchSafe,
    routeCount: routes.length,
    diagnostics: compiled.diagnostics ?? [],
    routes,
  };
}

export const inspectCompiledIRReport = inspectCompiledIR;
