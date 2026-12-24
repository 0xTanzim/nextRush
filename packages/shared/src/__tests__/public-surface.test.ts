import { describe, expect, expectTypeOf, it } from 'vitest';
import * as sharedApi from '../index';
import * as sharedEncodingApi from '../encoding';
import * as sharedErrorApi from '../error';
import * as sharedExecutorApi from '../executor';
import * as sharedHttpApi from '../http';
import * as sharedNetApi from '../net';
import * as sharedSchemaApi from '../schema';
import * as sharedSettleApi from '../settle';
import * as sharedTextApi from '../text';
import * as sharedThenableApi from '../thenable';
import * as sharedTimeApi from '../time';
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
      'StructuredError',
      'appendStagesWithAfter',
      'classifyStageEffects',
      'classifyStageKind',
      'collectCollapsedDuplicatePaths',
      'compileSlotWithPrefix',
      'compileStageExecutor',
      'compose',
      'composePipeline',
      'constantTimeEqual',
      'createCursorMiddlewareRunner',
      'createEmptyMiddlewareRunner',
      'createFourMiddlewareRunner',
      'createHmacKeyCache',
      'createRetryableLazy',
      'createSingleMiddlewareRunner',
      'createThreeMiddlewareRunner',
      'createTwoMiddlewareRunner',
      'describeThrown',
      'emitDoubleResponseWarning',
      'encodeLiteralUriSpecials',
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
      'isCookieOws',
      'isHttpToken',
      'isIpInCidr',
      'isMiddleware',
      'isNodeReadable',
      'readStreamBounded',
      'isPrivateOrMetadataHost',
      'isStandardSchema',
      'isThenable',
      'isValidExecutionTier',
      'isValidIpv4',
      'isValidIpv6',
      'isValidRouteCapsMask',
      'isValidStageEffectsMask',
      'isValidStageKind',
      'isValidUuid',
      'isWildcardShadowing',
      'matchExplainPattern',
      'matchesPatternCaseInsensitive',
      'matchesSegmentPrefix',
      'methodToId',
      'monotonicNowMs',
      'normalizeAxExplainPath',
      'normalizeExplainPath',
      'parseIpv4Int',
      'parseIpv6Groups',
      'parseSizeLimit',
      'rejectMultipleNext',
      'rejectSyncError',
      'resetRouteMiss404',
      'resolveMountPathEquivalence',
      'runStandardSchemaSyncOrAsync',
      'safeDecodeURIComponent',
      'safeReadNumber',
      'safeReadString',
      'settleHandlerReturn',
      'stageToMiddleware',
      'stampMiddlewareMeta',
      'tagStage',
      'tagStageEffects',
      'toBase64',
      'toBase64Url',
      'toError',
      'toStageIR',
      'utf8ByteLength',
      'wrapMountedExecutor',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('exports exactly the intended @nextrush/shared/executor runtime symbols', () => {
    expect(Object.keys(sharedExecutorApi).sort()).toEqual(
      [
        'MULTIPLE_NEXT_MESSAGE',
        'appendStagesWithAfter',
        'classifyStageEffects',
        'classifyStageKind',
        'compileSlotWithPrefix',
        'compileStageExecutor',
        'compose',
        'composePipeline',
        'createCursorMiddlewareRunner',
        'createEmptyMiddlewareRunner',
        'createFourMiddlewareRunner',
        'createSingleMiddlewareRunner',
        'createThreeMiddlewareRunner',
        'createTwoMiddlewareRunner',
        'emitDoubleResponseWarning',
        'flattenMiddleware',
        'invokeEntryStep',
        'invokeTerminalStep',
        'invokeUnrolledStep',
        'isMiddleware',
        'isValidExecutionTier',
        'isValidRouteCapsMask',
        'isValidStageEffectsMask',
        'isValidStageKind',
        'rejectMultipleNext',
        'rejectSyncError',
        'resetRouteMiss404',
        'stageToMiddleware',
        'stampMiddlewareMeta',
        'tagStage',
        'tagStageEffects',
        'toStageIR',
        'wrapMountedExecutor',
      ].sort(),
    );
  });

  it('locks every published domain subpath runtime surface', () => {
    expect(Object.keys(sharedSettleApi).sort()).toEqual(
      ['RESOLVED_PROMISE', 'settleHandlerReturn'].sort(),
    );
    expect(Object.keys(sharedErrorApi).sort()).toEqual(
      ['StructuredError', 'describeThrown', 'safeReadNumber', 'safeReadString', 'toError'].sort(),
    );
    expect(Object.keys(sharedHttpApi).sort()).toEqual(
      ['hdrBit', 'isBodylessMethod', 'isCookieOws', 'isHttpToken', 'methodToId'].sort(),
    );
    expect(Object.keys(sharedTimeApi).sort()).toEqual(['monotonicNowMs']);
    expect(Object.keys(sharedEncodingApi).sort()).toEqual(
      ['constantTimeEqual', 'createHmacKeyCache', 'fromBase64Url', 'toBase64', 'toBase64Url'].sort(),
    );
    expect(Object.keys(sharedNetApi).sort()).toEqual(
      [
        'isIpInCidr',
        'isPrivateOrMetadataHost',
        'isValidIpv4',
        'isValidIpv6',
        'parseIpv4Int',
        'parseIpv6Groups',
      ].sort(),
    );
    expect(Object.keys(sharedTextApi).sort()).toEqual(
      [
        'collectCollapsedDuplicatePaths',
        'encodeLiteralUriSpecials',
        'escapeHtml',
        'formatBytes',
        'hasControlChar',
        'hasCtlChar',
        'hasDotSegment',
        'isNodeReadable',
        'readStreamBounded',
        'isValidUuid',
        'isWildcardShadowing',
        'matchExplainPattern',
        'matchesPatternCaseInsensitive',
        'matchesSegmentPrefix',
        'normalizeAxExplainPath',
        'normalizeExplainPath',
        'parseSizeLimit',
        'resolveMountPathEquivalence',
        'safeDecodeURIComponent',
        'utf8ByteLength',
      ].sort(),
    );
    expect(Object.keys(sharedSchemaApi).sort()).toEqual(
      [
        'formatStandardIssuePath',
        'formatStandardIssues',
        'isStandardSchema',
        'runStandardSchemaSyncOrAsync',
      ].sort(),
    );
    expect(Object.keys(sharedThenableApi).sort()).toEqual(['createRetryableLazy', 'isThenable']);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ComposeOptions, ComposedMiddleware, CompileStageOptions];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
