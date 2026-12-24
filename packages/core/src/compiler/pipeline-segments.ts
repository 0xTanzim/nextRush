import type {
  CompiledRouteIR,
  KnowledgeState,
  Middleware,
  MiddlewareMeta,
  Router,
  StageIR,
} from '@nextrush/types';
import { toStageIR } from '@nextrush/shared/executor';
import { guardOwnsRoute, type GlobalStackModel, type MountSegmentPlan } from './dispatch-plan';
import { markAssignmentCaseSensitive } from './dispatch-guard-cache';
import { assignMountOwnership, type MountGuardSpec } from './mount-ownership';

export type PipelineSegment =
  | {
      readonly kind: 'stage';
      readonly middleware: Middleware;
      readonly seq: number;
      readonly category?: string;
      readonly meta?: MiddlewareMeta;
    }
  | {
      readonly kind: 'baked-mount';
      readonly prefixes: readonly string[];
      readonly mountPath: string | readonly string[];
      readonly router: Router;
      readonly state?: KnowledgeState;
      readonly patterns?: readonly string[];
      readonly ordinals?: readonly number[];
      readonly applied?: boolean;
      readonly claimedDuringBoot?: boolean;
      readonly seq: number;
    }
  | {
      readonly kind: 'unbaked-mount';
      readonly prefixes: readonly string[];
      readonly middleware: Middleware;
      readonly router: Router;
      readonly state?: KnowledgeState;
      readonly seq: number;
    }
  | {
      readonly kind: 'root';
      readonly seq: number;
    }
  | {
      readonly kind: 'error-marker';
      readonly seq: number;
    };

export function buildSegmentStackModel(
  segments: readonly PipelineSegment[],
  rawRoutes: readonly CompiledRouteIR[],
  caseSensitive = false
): GlobalStackModel {
  const specs: MountGuardSpec[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg?.kind === 'baked-mount') {
      specs.push({
        index: i,
        prefixes: seg.prefixes,
        ...(seg.patterns !== undefined ? { patterns: seg.patterns } : {}),
        ...(seg.ordinals !== undefined ? { ordinals: seg.ordinals } : {}),
      });
    }
  }

  const computedAssignments =
    specs.length > 0
      ? assignMountOwnership(rawRoutes, specs, Number.POSITIVE_INFINITY, caseSensitive)
      : [];
  const guardSegments: MountSegmentPlan[] = [];
  const beforeRootStages: StageIR[] = [];
  const postStages: StageIR[] = [];
  let deltaStages: StageIR[] = [];
  let sawRoot = false;
  let hasUnbakedMounts = false;
  let guardIdx = 0;
  let stageIdx = 0;

  for (const seg of segments) {
    if (seg.kind === 'root') {
      sawRoot = true;
      continue;
    }
    if (seg.kind === 'error-marker') {
      continue;
    }
    if (seg.kind === 'baked-mount') {
      const assignment = computedAssignments[guardIdx++];
      if (assignment !== undefined) {
        if (caseSensitive) {
          markAssignmentCaseSensitive(assignment);
        }
        guardSegments.push({ preStages: deltaStages, assignment });
        deltaStages = [];
      }
      continue;
    }
    if (seg.kind === 'unbaked-mount') {
      hasUnbakedMounts = true;
    }
    const stage = toStageIR(seg.middleware, stageIdx++);
    if (sawRoot) {
      postStages.push(stage);
    } else {
      beforeRootStages.push(stage);
      deltaStages.push(stage);
    }
  }

  const fallbackStages = [...beforeRootStages, ...postStages];
  return {
    guardSegments,
    rootPreStages: deltaStages,
    postStages,
    fallbackStages,
    hasGlobalFallback: fallbackStages.length > 0,
    hasUnbakedMounts,
  };
}

export function resolveRoutePreStages(
  route: CompiledRouteIR,
  model: GlobalStackModel
): readonly StageIR[] {
  const cumulative: StageIR[] = [];
  for (const seg of model.guardSegments) {
    for (const s of seg.preStages) cumulative.push(s);
    if (guardOwnsRoute(seg.assignment, route)) {
      return cumulative;
    }
  }
  for (const s of model.rootPreStages) cumulative.push(s);
  return cumulative;
}
