import { describe, expect, expectTypeOf, it } from 'vitest';
import * as sharedApi from '../index';
import * as sharedEncodingApi from '../encoding';
import * as sharedErrorApi from '../error';
import * as sharedExecutorApi from '../executor';
import * as sharedHttpApi from '../http';
import * as sharedMetadataApi from '../metadata';
import * as sharedNetApi from '../net';
import * as sharedRoutePathApi from '../route-path';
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
      'classifySecurityCapabilities',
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
      'filterEffectiveStages',
      'flattenMiddleware',
      'formatBytes',
      'formatStandardIssuePath',
      'formatStandardIssues',
      'freezeStandardSchemaWrapper',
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
      'isMutatingMethod',
      'isNodeReadable',
      'readStreamBounded',
      'isPrivateOrMetadataHost',
      'isSecurityCapability',
      'isStageEffectiveForMethod',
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
      'markSkipOnBodyless',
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
      'readStandardSchema',
      'recordWrappedStageOrigins',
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
      'stageWrapsOrigin',
      'stampMiddlewareMeta',
      'tagStage',
      'tagSecurityCapabilities',
      'tagStageEffects',
      'toBase64',
      'toBase64Url',
      'toError',
      'toStageIR',
      'utf8ByteLength',
      'verifyRouteSecurityPolicy',
      'wrapMountedExecutor',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });

  it('exports exactly the intended @nextrush/shared/executor runtime symbols', () => {
    expect(Object.keys(sharedExecutorApi).sort()).toEqual(
      [
        'MULTIPLE_NEXT_MESSAGE',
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
        'createFourMiddlewareRunner',
        'createSingleMiddlewareRunner',
        'createThreeMiddlewareRunner',
        'createTwoMiddlewareRunner',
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
        'stageToMiddleware',
        'stageWrapsOrigin',
        'stampMiddlewareMeta',
        'tagStage',
        'tagSecurityCapabilities',
        'tagStageEffects',
        'toStageIR',
        'verifyRouteSecurityPolicy',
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
      ['hdrBit', 'isBodylessMethod', 'isCookieOws', 'isHttpToken', 'isMutatingMethod', 'methodToId'].sort(),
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
        'freezeStandardSchemaWrapper',
        'isStandardSchema',
        'readStandardSchema',
        'runStandardSchemaSyncOrAsync',
      ].sort(),
    );
    expect(Object.keys(sharedThenableApi).sort()).toEqual(['createRetryableLazy', 'isThenable']);
    expect(Object.keys(sharedMetadataApi).sort()).toEqual(
      [
        'DEFAULT_MAX_PROTO_DEPTH',
        'isAuthPolicyPreserved',
        'isPlainMetadataContainer',
        'isRouteAuthPolicy',
        'readCanonicalAuthPolicy',
        'readDataProperty',
        'readDescriptorChain',
      ].sort(),
    );
    expect(Object.keys(sharedRoutePathApi).sort()).toEqual(
      ['normalizeRouteParityKey', 'normalizeRoutePattern', 'routeIdentityKey'].sort(),
    );
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [ComposeOptions, ComposedMiddleware, CompileStageOptions];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
