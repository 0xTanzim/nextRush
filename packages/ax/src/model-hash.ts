import { IR_COMPILER_VERSION } from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR } from '@nextrush/types';
import { sha256Hex } from './sha256';
import {
  canonicalJson,
  projectRoute,
  toSemanticProjection,
  type SemanticAppProjection,
  type SemanticRouteProjection,
} from './semantic-projection';

function isSemanticStageProjection(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'kindName' in value &&
    'effectNames' in value &&
    'epistemicState' in value
  );
}

function isSemanticRouteProjection(
  route: CompiledRouteIR | SemanticRouteProjection
): route is SemanticRouteProjection {
  if ('handler' in route || 'id' in route) return false;
  const stages = (route as { readonly stages?: unknown }).stages;
  if (Array.isArray(stages) && stages.length > 0) {
    return stages.every(isSemanticStageProjection);
  }
  return (
    Array.isArray(stages) &&
    'caps' in route &&
    'autoHead' in route &&
    typeof (route as { readonly pattern?: unknown }).pattern === 'string'
  );
}

export function computeRouteSemanticHash(
  route: CompiledRouteIR | SemanticRouteProjection
): string {
  const projectedRoute = isSemanticRouteProjection(route) ? route : projectRoute(route);
  return sha256Hex(canonicalJson(projectedRoute));
}

export function hashSemanticProjection(projection: SemanticAppProjection): string {
  return sha256Hex(canonicalJson(projection));
}

export function hashPlanProjection(
  projection: SemanticAppProjection,
  compilerVersion: number = IR_COMPILER_VERSION
): string {
  return sha256Hex(
    canonicalJson({
      compilerVersion,
      projection: {
        ...projection,
        routes: [...projection.staticRoutes, ...projection.dynamicRoutes].map((route) => ({
          ...route,
          slotKind: route.stages.length === 1 && route.stages[0]?.kindName === 'HANDLER' ? 'direct-handler' : 'pipeline',
          hasPreStages: route.stages[0]?.kindName !== 'HANDLER',
          bodyless: route.autoHead,
          guardOwnership: route.stages.some((stage) => stage.kindName === 'GUARD'),
        })),
      },
    })
  );
}

export function computeSemanticHash(ir: CompiledAppIR): string {
  return hashSemanticProjection(toSemanticProjection(ir));
}

export function computePlanHash(
  ir: CompiledAppIR,
  compilerVersion: number = IR_COMPILER_VERSION
): string {
  return hashPlanProjection(toSemanticProjection(ir), compilerVersion);
}

export function computeModelHash(ir: CompiledAppIR): string {
  return computeSemanticHash(ir);
}
