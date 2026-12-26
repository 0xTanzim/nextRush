import { describe, expect, it } from 'vitest';
import * as rootApi from '../index.js';
import * as httpApi from '../http.js';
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
      'HTTP_METHODS',
      'HttpStatus',
      'OUTGOING_RESPONSE',
      'REMOVE_RESPONSE_HEADER_KEY',
      'RESOLVED_PROMISE',
      'SET_TRUSTED_HEADERS',
      'collectCollapsedDuplicatePaths',
      'constantTimeEqual',
      'createHmacKeyCache',
      'createRetryableLazy',
      'encodeLiteralUriSpecials',
      'escapeHtml',
      'formatBytes',
      'fromBase64',
      'fromBase64Url',
      'hasControlChar',
      'hasCtlChar',
      'hasDotDotSegment',
      'hasDotSegment',
      'hasTraversalSegment',
      'hdrBit',
      'isBodylessMethod',
      'isCookieOws',
      'isHttpToken',
      'isIpInCidr',
      'isMutatingMethod',
      'isNodeReadable',
      'isPlainMetadataContainer',
      'isPrivateOrMetadataHost',
      'isThenable',
      'isValidIpv4',
      'isValidIpv6',
      'isValidUuid',
      'matchesSegmentPrefix',
      'methodToId',
      'monotonicNowMs',
      'normalizeAxExplainPath',
      'parseContentLength',
      'parseIpv4Int',
      'parseIpv6Groups',
      'parseSizeLimit',
      'readDataProperty',
      'readDescriptorChain',
      'readStreamBounded',
      'resolveMountPathEquivalence',
      'safeDecodeURIComponent',
      'toBase64',
      'toBase64Url',
      'utf8ByteLength',
    ]);
  });

  it('locks subpath exports', () => {
    expect(Object.keys(httpApi).sort()).toEqual([
      'ContentType',
      'HTTP_METHODS',
      'HttpStatus',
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
      'isValidIpv4',
      'isValidIpv6',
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
      'isPlainMetadataContainer',
      'readDataProperty',
      'readDescriptorChain',
    ]);
    expect(Object.keys(symbolsApi).sort()).toEqual([
      'BODY_READER',
      'GET_RESPONSE_HEADER_KEY',
      'OUTGOING_RESPONSE',
      'REMOVE_RESPONSE_HEADER_KEY',
      'SET_TRUSTED_HEADERS',
    ]);
    expect(Object.keys(textApi).sort()).toEqual([
      'collectCollapsedDuplicatePaths',
      'encodeLiteralUriSpecials',
      'escapeHtml',
      'formatBytes',
      'hasControlChar',
      'hasCtlChar',
      'hasDotDotSegment',
      'hasDotSegment',
      'hasTraversalSegment',
      'isNodeReadable',
      'isValidUuid',
      'matchesSegmentPrefix',
      'normalizeAxExplainPath',
      'parseSizeLimit',
      'readStreamBounded',
      'resolveMountPathEquivalence',
      'safeDecodeURIComponent',
      'utf8ByteLength',
    ]);
  });
});
