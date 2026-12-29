import { describe, expect, it } from 'vitest';
import * as rootApi from '../index.js';
import * as alsApi from '../als.js';
import * as httpApi from '../http.js';
import * as jsonApi from '../json.js';
import * as netApi from '../net.js';
import * as encodingApi from '../encoding.js';
import * as timeApi from '../time.js';
import * as thenableApi from '../thenable.js';
import * as textApi from '../text.js';
import * as metadataApi from '../metadata.js';
import * as symbolsApi from '../symbols.js';

describe('@nextrush/http-codec public surface', () => {
  it('locks the root export list', () => {
    expect(Object.keys(rootApi).sort()).toEqual([
      'BODY_READER',
      'ContentType',
      'DEFAULT_MAX_PROTO_DEPTH',
      'GET_RESPONSE_HEADER_KEY',
      'HOST_INSPECTION_PORT',
      'HTTP_METHODS',
      'HttpStatus',
      'OUTGOING_RESPONSE',
      'REMOVE_RESPONSE_HEADER_KEY',
      'RESOLVED_PROMISE',
      'ROUTER_LEDGER',
      'SET_TRUSTED_HEADERS',
      'assertHeaderSafe',
      'collectCollapsedDuplicatePaths',
      'constantTimeEqual',
      'createHmacKeyCache',
      'createLazyAls',
      'createRetryableLazy',
      'encodeLiteralUriSpecials',
      'escapeHtml',
      'formatBytes',
      'fromBase64',
      'fromBase64Url',
      'getCachedDecoder',
      'hasCtlChar',
      'hasDotDotSegment',
      'hasDotSegment',
      'hasEscapedProtoRisk',
      'hasForbiddenProtoKeyDeep',
      'hasTraversalSegment',
      'hdrBit',
      'isBodylessMethod',
      'isCookieOws',
      'isForbiddenProtoKey',
      'isHttpToken',
      'isIpInCidr',
      'isMutatingMethod',
      'isNodeReadable',
      'isPlainMetadataContainer',
      'isPrivateOrMetadataHost',
      'isThenable',
      'isValidCidrOrIp',
      'isValidClientIp',
      'isValidIpv4',
      'isValidIpv6',
      'isValidUuid',
      'joinNormalizedPath',
      'matchesSegmentPrefix',
      'methodToId',
      'monotonicNowMs',
      'normalizeAxExplainPath',
      'normalizeCanonicalIp',
      'parseContentLength',
      'parseIpv4Int',
      'parseIpv6Groups',
      'parseSizeLimit',
      'readDataProperty',
      'readDescriptorChain',
      'readStreamBounded',
      'resolveMountPathEquivalence',
      'safeDecodeSegment',
      'safeDecodeURIComponent',
      'scanJsonDepthAndEscape',
      'setBoundedLru',
      'toBase64',
      'toBase64Url',
      'utf8ByteLength',
    ]);
  });

  it('locks subpath exports', () => {
    expect(Object.keys(alsApi).sort()).toEqual(['createLazyAls']);
    expect(Object.keys(jsonApi).sort()).toEqual(['scanJsonDepthAndEscape']);
    expect(Object.keys(httpApi).sort()).toEqual([
      'ContentType',
      'HTTP_METHODS',
      'HttpStatus',
      'assertHeaderSafe',
      'hdrBit',
      'isBodylessMethod',
      'isCookieOws',
      'isHttpToken',
      'isMutatingMethod',
      'methodToId',
      'parseContentLength',
    ]);
    expect(Object.keys(netApi).sort()).toEqual([
      'isIpInCidr',
      'isPrivateOrMetadataHost',
      'isValidCidrOrIp',
      'isValidClientIp',
      'isValidIpv4',
      'isValidIpv6',
      'normalizeCanonicalIp',
      'parseIpv4Int',
      'parseIpv6Groups',
    ]);
    expect(Object.keys(encodingApi).sort()).toEqual([
      'constantTimeEqual',
      'createHmacKeyCache',
      'fromBase64',
      'fromBase64Url',
      'toBase64',
      'toBase64Url',
    ]);
    expect(Object.keys(timeApi).sort()).toEqual(['monotonicNowMs']);
    expect(Object.keys(thenableApi).sort()).toEqual(['RESOLVED_PROMISE', 'createRetryableLazy', 'isThenable']);
    expect(Object.keys(metadataApi).sort()).toEqual([
      'DEFAULT_MAX_PROTO_DEPTH',
      'hasEscapedProtoRisk',
      'hasForbiddenProtoKeyDeep',
      'isForbiddenProtoKey',
      'isPlainMetadataContainer',
      'readDataProperty',
      'readDescriptorChain',
    ]);
    expect(Object.keys(symbolsApi).sort()).toEqual([
      'BODY_READER',
      'GET_RESPONSE_HEADER_KEY',
      'HOST_INSPECTION_PORT',
      'OUTGOING_RESPONSE',
      'REMOVE_RESPONSE_HEADER_KEY',
      'ROUTER_LEDGER',
      'SET_TRUSTED_HEADERS',
    ]);
    expect(Object.keys(textApi).sort()).toEqual([
      'collectCollapsedDuplicatePaths',
      'encodeLiteralUriSpecials',
      'escapeHtml',
      'formatBytes',
      'getCachedDecoder',
      'hasCtlChar',
      'hasDotDotSegment',
      'hasDotSegment',
      'hasTraversalSegment',
      'isNodeReadable',
      'isValidUuid',
      'joinNormalizedPath',
      'matchesSegmentPrefix',
      'normalizeAxExplainPath',
      'parseSizeLimit',
      'readStreamBounded',
      'resolveMountPathEquivalence',
      'safeDecodeSegment',
      'safeDecodeURIComponent',
      'setBoundedLru',
      'utf8ByteLength',
    ]);
  });
});
