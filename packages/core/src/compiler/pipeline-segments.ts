import type {
  CompiledRouteIR,
  KnowledgeState,
  Middleware,
  MiddlewareMeta,
  Router,
  StageIR,
} from '@nextrush/types';
import { toStageIR } from '@nextrush/stage-meta';
import type { GlobalStackModel } from './dispatch-plan';
import {
  assignMountSeq,
  routeOwner,
  type MountSegmentPlan,
  type MountSeqSpec,
} from './mount-seq-dispatch';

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
  const specs: MountSeqSpec[] = [];
  for (const seg of segments) {
    if (seg.kind === 'baked-mount') {
      specs.push({
        mountSeq: specs.length,
        prefixes: seg.prefixes,
        ...(seg.patterns !== undefined ? { patterns: seg.patterns } : {}),
        ...(seg.ordinals !== undefined ? { ordinals: seg.ordinals } : {}),
      });
    }
  }

  const routeMountSeq =
    specs.length > 0 ? assignMountSeq(rawRoutes, specs, caseSensitive) : undefined;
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
      guardSegments.push({ preStages: deltaStages, mountSeq: guardIdx++ });
      deltaStages = [];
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
    ...(routeMountSeq !== undefined ? { routeMountSeq } : {}),
  };
}

const CUMULATIVE_PRE_STAGES = new WeakMap<GlobalStackModel, readonly (readonly StageIR[])[]>();

function getCumulativePreStages(model: GlobalStackModel): readonly (readonly StageIR[])[] {
  const cached = CUMULATIVE_PRE_STAGES.get(model);
  if (cached !== undefined) return cached;
  const gLen = model.guardSegments.length;
  const byOwner: (readonly StageIR[])[] = new Array(gLen + 1);
  let acc: StageIR[] = [];
  for (let i = 0; i < gLen; i++) {
    acc = [...acc, ...model.guardSegments[i]!.preStages];
    byOwner[i] = acc;
  }
  byOwner[gLen] = model.rootPreStages.length > 0 ? [...acc, ...model.rootPreStages] : acc;
  CUMULATIVE_PRE_STAGES.set(model, byOwner);
  return byOwner;
}

export function resolveRoutePreStages(
  route: CompiledRouteIR,
  model: GlobalStackModel
): readonly StageIR[] {
  const owner = routeOwner(route, model.guardSegments, model.routeMountSeq);
  const byOwner = getCumulativePreStages(model);
  return byOwner[owner >= 0 ? owner : model.guardSegments.length]!;
}
