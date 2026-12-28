import { describe, expect, it } from 'vitest';
import * as execApi from '../exec.js';
import * as metaApi from '../meta.js';
import * as policyApi from '../policy.js';
import * as rootApi from '../index.js';

describe('@nextrush/stage public surface', () => {
  it('locks the ./exec export list', () => {
    expect(Object.keys(execApi).sort()).toEqual([
      'MULTIPLE_NEXT_MESSAGE',
      'RESOLVED_PROMISE',
      'appendStagesWithAfter',
      'classifySecurityCapabilities',
      'classifyStageEffects',
      'classifyStageKind',
      'compileSlotWithPrefix',
      'compileStageExecutor',
      'compose',
      'composePipeline',
      'createCursorMiddlewareRunner',
      'createEmptyMiddlewareRunner',
      'createSingleMiddlewareRunner',
      'emitDoubleResponseWarning',
      'filterEffectiveStages',
      'flattenMiddleware',
      'invokeEntryStep',
      'invokeTerminalStep',
      'invokeUnrolledStep',
      'isMiddleware',
      'isSecurityCapability',
      'isStageEffectiveForMethod',
      'isValidExecutionTier',
      'isValidRouteCapsMask',
      'isValidStageEffectsMask',
      'isValidStageKind',
      'markSkipOnBodyless',
      'recordWrappedStageOrigins',
      'rejectMultipleNext',
      'rejectSyncError',
      'resetRouteMiss404',
      'settleHandlerReturn',
      'stageToMiddleware',
      'stageWrapsOrigin',
      'stampMiddlewareMeta',
      'tagSecurityCapabilities',
      'tagStage',
      'tagStageEffects',
      'toStageIR',
      'verifyRouteSecurityPolicy',
      'wrapMountedExecutor',
    ]);
  });

  it('locks the ./policy subpath export list', () => {
    expect(Object.keys(policyApi).sort()).toEqual(['verifyRouteSecurityPolicy']);
  });

  it('re-exports @nextrush/stage-meta from ./meta and combines ./exec + ./meta at root', () => {
    expect(Object.keys(metaApi)).toContain('defineMiddleware');
    expect(Object.keys(rootApi)).toContain('compose');
    expect(Object.keys(rootApi)).toContain('defineMiddleware');
  });
});
