import { describe, expect, expectTypeOf, it } from 'vitest';
import * as sharedApi from '../index';
import type {
  CompileStageOptions,
  ComposedMiddleware,
  ComposeOptions,
} from '../executor';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(sharedApi).sort();

    const expectedRuntime = [
      'MULTIPLE_NEXT_MESSAGE',
      'RESOLVED_PROMISE',
      'appendStagesWithAfter',
      'classifyStageKind',
      'compileSlotWithPrefix',
      'compileStageExecutor',
      'compose',
      'composePipeline',
      'createCursorMiddlewareRunner',
      'createEmptyMiddlewareRunner',
      'createFourMiddlewareRunner',
      'createHmacKeyCache',
      'createSingleMiddlewareRunner',
      'createThreeMiddlewareRunner',
      'createTwoMiddlewareRunner',
      'describeThrown',
      'emitDoubleResponseWarning',
      'escapeHtml',
      'flattenMiddleware',
      'formatBytes',
      'formatStandardIssuePath',
      'formatStandardIssues',
      'fromBase64Url',
      'hasControlChar',
      'hasCtlChar',
      'hasDotSegment',
      'hdrBit',
      'invokeEntryStep',
      'invokeTerminalStep',
      'invokeUnrolledStep',
      'isBodylessMethod',
      'isForbiddenProtoKey',
      'isIpInCidr',
      'isMiddleware',
      'isNodeReadable',
      'isPrivateOrMetadataHost',
      'isThenable',
      'isValidIpv4',
      'isValidIpv6',
      'isValidUuid',
      'isWildcardShadowing',
      'methodToId',
      'monotonicNowMs',
      'normalizeExplainPath',
      'parseIpv4Int',
      'parseIpv6Groups',
      'parseSizeLimit',
      'rejectMultipleNext',
      'rejectSyncError',
      'resetRouteMiss404',
      'runStandardSchemaSyncOrAsync',
      'settleHandlerReturn',
      'stageToMiddleware',
      'tagStage',
      'toBase64',
      'toBase64Url',
      'toError',
      'toStageIR',
      'utf8ByteLength',
      'wrapMountedExecutor',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ComposeOptions, ComposedMiddleware, CompileStageOptions];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
