import {
  RouteCaps,
  type CompiledAppIR,
  type ExecutionTier,
  type HttpMethod,
  type ParamDescriptorIR,
} from '@nextrush/types';
import type { Application } from '../application';

export interface CompiledRouteDiagnostic {
  readonly id: number;
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly executionTier: ExecutionTier;
  readonly caps: number;
  readonly deoptReasons: readonly string[];
  readonly params: readonly ParamDescriptorIR[];
  readonly allowHeader: string;
  readonly autoHead: boolean;
}

export interface CompiledIRDiagnostic {
  readonly modelHash: string;
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly routeCount: number;
  readonly routes: readonly CompiledRouteDiagnostic[];
}

function describeDeoptReasons(
  caps: number,
  executionTier: ExecutionTier,
  hasTelemetry: boolean,
  hasGlobalFallback: boolean
): string[] {
  const reasons: string[] = [];
  if ((caps & RouteCaps.HAS_ONION_WRAPPER) !== 0) {
    reasons.push('HAS_ONION_WRAPPER');
  }
  if (hasTelemetry || (caps & RouteCaps.HAS_TELEMETRY) !== 0) {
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

export function inspectCompiledIR(app: Application): CompiledIRDiagnostic {
  const compiled = app.compile();
  const ir: CompiledAppIR = compiled.ir;
  const routes: CompiledRouteDiagnostic[] = ir.routes.map((r) => ({
    id: r.id,
    method: r.method,
    pattern: r.pattern,
    executionTier: r.executionTier,
    caps: r.caps,
    deoptReasons: describeDeoptReasons(
      r.caps,
      r.executionTier,
      ir.hasTelemetry,
      compiled.hasGlobalFallback
    ),
    params: r.params,
    allowHeader: r.allowHeader,
    autoHead: r.autoHead,
  }));

  return {
    modelHash: ir.modelHash,
    hasTelemetry: ir.hasTelemetry,
    isProduction: ir.isProduction,
    routeCount: routes.length,
    routes,
  };
}
