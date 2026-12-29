import type {
  CompiledApp,
  CompiledRouteIR,
  ExecutionTier,
  HttpMethod,
  KnowledgeState,
  Middleware,
  ParamDescriptorIR,
  RouteCapsMask,
  SecurityCapability,
  StageEffectsMask,
  StageIR,
  StageKindValue,
} from '@nextrush/types';
import type { Application } from './application';
import { compileApp, type CompilableApplication } from './compiler/compile-app';
import { registerCompiler } from './compiler/index';
import type { PipelineSegment } from './compiler/pipeline-segments';
import {
  extractClosedRouteMeta,
  type ClosedRouteMeta,
} from './compiler/plan-builder';

export type { ClosedRouteMeta, ClosedRouteMetaSchemas } from './compiler/plan-builder';

export interface AppManifestStage {
  readonly kind: StageKindValue;
  readonly name: string;
  readonly originStageId?: number;
  readonly effects?: StageEffectsMask;
  readonly securityCapabilities?: readonly SecurityCapability[];
  readonly skipOnBodyless?: boolean;
}

export interface AppManifestRoute {
  readonly id: number;
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly isWildcard: boolean;
  readonly autoHead: boolean;
  readonly allowHeader: string;
  readonly caps: RouteCapsMask;
  readonly executionTier: ExecutionTier;
  readonly params: readonly ParamDescriptorIR[];
  readonly staticSegments: readonly (string | null)[];
  readonly acceptQuery?: readonly string[];
  readonly metadata?: ClosedRouteMeta;
  readonly stages: readonly AppManifestStage[];
}

export interface AppManifestSegmentSummary {
  readonly kind: PipelineSegment['kind'];
  readonly seq: number;
  readonly name?: string;
  readonly category?: string;
  readonly prefixes?: readonly string[];
  readonly state?: KnowledgeState;
  readonly routeCount?: number;
}

export interface AppManifest {
  readonly schema: 'nextrush.manifest.v1';
  readonly irSchemaVersion: number;
  readonly routes: readonly AppManifestRoute[];
  readonly fallbackStages: readonly AppManifestStage[];
  readonly segments?: readonly AppManifestSegmentSummary[];
  readonly hasTelemetry: boolean;
  readonly isProduction: boolean;
  readonly strict: boolean;
  readonly caseSensitive: boolean;
}

function projectStage(stage: StageIR, originStageId?: number): AppManifestStage {
  const securityCapabilities =
    stage.securityCapabilities !== undefined && stage.securityCapabilities.length > 0
      ? Object.freeze(stage.securityCapabilities.slice())
      : undefined;
  return Object.freeze({
    kind: stage.kind,
    name: stage.name,
    ...(originStageId !== undefined ? { originStageId } : {}),
    ...(stage.effects !== undefined ? { effects: stage.effects } : {}),
    ...(securityCapabilities !== undefined ? { securityCapabilities } : {}),
    ...(stage.skipOnBodyless === true ? { skipOnBodyless: true } : {}),
  });
}

function projectParam(param: ParamDescriptorIR): ParamDescriptorIR {
  if (param.constraint === undefined) {
    return Object.freeze({ ...param });
  }
  const constraint =
    param.constraint.kind === 'enum'
      ? Object.freeze({ ...param.constraint, values: Object.freeze(param.constraint.values.slice()) })
      : Object.freeze({ ...param.constraint });
  return Object.freeze({ ...param, constraint });
}

function projectRoute(route: CompiledRouteIR, getOriginId: (stage: StageIR) => number): AppManifestRoute {
  const metadata = extractClosedRouteMeta(route.metadata);
  const acceptQuery =
    route.acceptQuery !== undefined ? Object.freeze(route.acceptQuery.slice()) : undefined;
  const params = Object.freeze(route.params.map(projectParam));
  const staticSegments = Object.freeze(route.staticSegments.slice());
  const stages = Object.freeze(route.stages.map((s) => projectStage(s, getOriginId(s))));
  return Object.freeze({
    id: route.id,
    method: route.method,
    pattern: route.pattern,
    ...(route.mountPrefix !== undefined ? { mountPrefix: route.mountPrefix } : {}),
    isWildcard: route.isWildcard,
    autoHead: route.autoHead,
    allowHeader: route.allowHeader,
    caps: route.caps,
    executionTier: route.executionTier,
    params,
    staticSegments,
    ...(acceptQuery !== undefined ? { acceptQuery } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    stages,
  });
}

function projectSegments(segments: readonly PipelineSegment[]): readonly AppManifestSegmentSummary[] {
  const out: AppManifestSegmentSummary[] = new Array<AppManifestSegmentSummary>(segments.length);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.kind === 'stage') {
      out[i] = Object.freeze({
        kind: seg.kind,
        seq: seg.seq,
        ...(seg.meta?.name !== undefined ? { name: seg.meta.name } : {}),
        ...(seg.category !== undefined ? { category: seg.category } : {}),
      });
    } else if (seg.kind === 'baked-mount') {
      out[i] = Object.freeze({
        kind: seg.kind,
        seq: seg.seq,
        prefixes: Object.freeze(seg.prefixes.slice()),
        ...(seg.state !== undefined ? { state: seg.state } : {}),
        ...(seg.patterns !== undefined ? { routeCount: seg.patterns.length } : {}),
      });
    } else if (seg.kind === 'unbaked-mount') {
      out[i] = Object.freeze({
        kind: seg.kind,
        seq: seg.seq,
        prefixes: Object.freeze(seg.prefixes.slice()),
        ...(seg.state !== undefined ? { state: seg.state } : {}),
      });
    } else {
      out[i] = Object.freeze({
        kind: seg.kind,
        seq: seg.seq,
      });
    }
  }
  return Object.freeze(out);
}

export function projectCompiledManifest(
  compiled: CompiledApp,
  segments?: readonly PipelineSegment[]
): AppManifest {
  const ir = compiled.ir;
  let originId = 0;
  const byStage = new Map<StageIR, number>();
  const byFn = new Map<Middleware, number>();
  const getOriginId = (stage: StageIR): number => {
    const existingStage = byStage.get(stage);
    if (existingStage !== undefined) return existingStage;
    const existingFn = byFn.get(stage.fn);
    if (existingFn !== undefined) {
      byStage.set(stage, existingFn);
      return existingFn;
    }
    const id = originId++;
    byStage.set(stage, id);
    byFn.set(stage.fn, id);
    return id;
  };
  const fallbackStages = Object.freeze(
    ir.fallbackStages.map((s) => projectStage(s, getOriginId(s)))
  );
  const routes = Object.freeze(ir.routes.map((r) => projectRoute(r, getOriginId)));
  return Object.freeze({
    schema: 'nextrush.manifest.v1',
    irSchemaVersion: ir.irSchemaVersion,
    routes,
    fallbackStages,
    ...(segments !== undefined ? { segments: projectSegments(segments) } : {}),
    hasTelemetry: ir.hasTelemetry,
    isProduction: ir.isProduction,
    strict: ir.strict,
    caseSensitive: ir.caseSensitive,
  });
}

export function buildAppManifest(app: CompilableApplication | Application): AppManifest {
  registerCompiler();
  const compiled = compileApp(app);
  return projectCompiledManifest(compiled, app._segments);
}
