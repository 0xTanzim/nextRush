import { describe, expect, expectTypeOf, it } from 'vitest';
import * as runtimeApi from '../index';
import {
  BunProfile,
  CloudflareProfile,
  DEFAULT_BODY_LIMIT,
  DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_UNIVERSAL_TIMEOUT_MS,
  DenoDeployProfile,
  DenoProfile,
  EdgeProfile,
  LambdaProfile,
  METHODS_WITHOUT_BODY,
  NodeProfile,
  UniversalWebContext,
  VercelEdgeProfile,
  createUniversalFetchHandler,
} from '../index';
import type {
  BodySource,
  BodySourceOptions,
  BootableApp,
  BootGate,
  BootGateOptions,
  CapabilityProfile,
  ClientIpOptions,
  CombinedAbort,
  EdgeRuntimeInfo,
  HeaderLookup,
  HeaderWriter,
  ProxyTrust,
  ResolvedResponseArgs,
  Runtime,
  RuntimeCapabilities,
  RuntimeInfo,
  ServerStartErrorCode,
  UniversalContextOptions,
  UniversalExecutionContext,
  UniversalFetchOptions,
  WebRunnerApp,
  WebRunnerContext,
  WebRunnerOptions,
} from '../index';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(runtimeApi).sort();

    const expectedRuntime = [
      'detectEdgeRuntime',
      'detectPlatform',
      'detectRuntime',
      'capabilitiesFor',
      'getRuntime',
      'getRuntimeCapabilities',
      'getRuntimeInfo',
      'getRuntimeVersion',
      'isBun',
      'isDeno',
      'isEdge',
      'isNode',
      'isRuntime',
      'resetRuntimeCache',

      'BunProfile',
      'CloudflareProfile',
      'DenoDeployProfile',
      'DenoProfile',
      'EdgeProfile',
      'LambdaProfile',
      'NodeProfile',
      'VercelEdgeProfile',
      'capabilityProfileFor',

      'EMPTY_QUERY',
      'parseQueryRange',
      'parseQueryString',

      'DEFAULT_KEEP_ALIVE_TIMEOUT_MS',
      'DEFAULT_SHUTDOWN_TIMEOUT_MS',
      'DEFAULT_TIMEOUT_MS',
      'DEFAULT_UNIVERSAL_TIMEOUT_MS',
      'METHODS_WITHOUT_BODY',
      'NULL_PROTO',
      'createNullProtoBag',

      'getClientIp',
      'getEdgeClientIp',
      'headersToRecord',
      'isTrustedPeer',
      'isValidClientIp',
      'resolveByHopCount',
      'resolveByPeerList',
      'resolveClientIp',

      'combineAbortSignal',
      'deriveDeadlineSignal',

      'normalizeStartupError',
      'ServerStartError',

      'UNINITIALIZED_COOKIES',
      'UNINITIALIZED_SIGNED_COOKIES',

      'applyResponseHeaders',
      'assertResponseStatus',
      'resolveResponseArgs',

      'assertHeaderSafe',
      'isBodylessResponse',
      'jsonErrorResponse',
      'WebResponseBuilder',

      'OutgoingResponse',

      'measureBodyLength',
      'prepareBody',
      'serializeJson',
      'LAST_RESORT_ERROR_STATUS',
      'unansweredErrorBody',

      'UniversalWebContext',
      'WebContextBase',

      'createBootGate',

      'DeadlineScheduler',
      'createUniversalFetchHandler',
      'buildNativeRouteTable',
      'createNativeRouteHandler',
      'createWebRunner',
      'isNativeRouteEligible',
      'SETTLE_TURNS',
      'memoizeAppSource',
      'resolveAppSourceSync',

      'EMPTY_WAIT_UNTIL_PROMISES',
      'SERVICE_UNAVAILABLE_JSON',
      'TARGET_SLOT',
      'createLoadShedder',
      'createServiceUnavailableResponse',
      'decodeTextBytes',
      'drainTrackedPromises',
      'parseTargetInto',
      'resolveGlobalWaitUntilContext',
      'trackBackgroundPromise',
      'drainAndCloseServer',
      'wireGracefulShutdown',

      'AbstractBodySource',
      'BodyConsumedError',
      'BodyTooLargeError',
      'RequestAbortedError',
      'DEFAULT_BODY_LIMIT',
      'EmptyBodySource',
      'WebBodySource',
      'createEmptyBodySource',
      'createWebBodySource',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof createUniversalFetchHandler).toBe('function');
    expect(typeof UniversalWebContext).toBe('function');
    expect(typeof DEFAULT_UNIVERSAL_TIMEOUT_MS).toBe('number');
    expect(typeof DEFAULT_TIMEOUT_MS).toBe('number');
    expect(typeof DEFAULT_KEEP_ALIVE_TIMEOUT_MS).toBe('number');
    expect(typeof DEFAULT_SHUTDOWN_TIMEOUT_MS).toBe('number');
    expect(METHODS_WITHOUT_BODY instanceof Set).toBe(true);
    expect(typeof DEFAULT_BODY_LIMIT).toBe('number');
    expect(NodeProfile).toBeDefined();
    expect(BunProfile).toBeDefined();
    expect(DenoProfile).toBeDefined();
    expect(DenoDeployProfile).toBeDefined();
    expect(EdgeProfile).toBeDefined();
    expect(CloudflareProfile).toBeDefined();
    expect(VercelEdgeProfile).toBeDefined();
    expect(LambdaProfile).toBeDefined();
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      BodySource,
      BodySourceOptions,
      Runtime,
      RuntimeCapabilities,
      RuntimeInfo,
      EdgeRuntimeInfo,
      CapabilityProfile,
      ClientIpOptions,
      HeaderLookup,
      HeaderWriter,
      ProxyTrust,
      ResolvedResponseArgs,
      CombinedAbort,
      ServerStartErrorCode,
      BootableApp<string>,
      BootGate<string>,
      BootGateOptions,
      UniversalContextOptions,
      UniversalExecutionContext,
      UniversalFetchOptions,
      WebRunnerApp<(ctx: never) => Promise<void>>,
      WebRunnerContext,
      WebRunnerOptions<never, undefined>,
    ];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
