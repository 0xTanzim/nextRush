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
  capabilityProfileFor,
  createUniversalFetchHandler,
} from '../index';
import type {
  AxCaptureFn,
  AxCaptureProvider,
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
      'SNAPSHOT_RESPONSE_HEADERS_KEY',

      'applyResponseHeaders',
      'applyStatusOrOptions',
      'assertResponseStatus',
      'readContextBody',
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

      'DEADLINE_CAPACITY_EXCEEDED_MESSAGE',
      'DeadlineScheduler',
      'deferMicrotasks',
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
      'createServerErrorHandler',
      'createServiceUnavailableResponse',
      'extractLoadShedPath',
      'wrapWithLoadShedder',
      'decodeTextBytes',
      'drainTrackedPromises',
      'getActiveAxCapture',
      'parseTargetInto',
      'registerAxCaptureProvider',
      'resolveGlobalWaitUntilContext',
      'trackBackgroundPromise',
      'drainAndCloseServer',
      'wireGracefulShutdown',

      'AbstractBodySource',
      'assertValidMaxBodySize',
      'BodyConsumedError',
      'BodyTooLargeError',
      'RequestAbortedError',
      'createStreamAbortedError',
      'DEFAULT_BODY_LIMIT',
      'EmptyBodySource',
      'WebBodySource',
      'createEmptyBodySource',
      'createWebBodySource',
      'resolveBodyLimit',
      'sameHeaderName',
      'specialHeaderMask',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    expect(typeof createUniversalFetchHandler).toBe('function');
    expect(typeof UniversalWebContext).toBe('function');
    expect(DEFAULT_UNIVERSAL_TIMEOUT_MS).toBe(24_000);
    expect(DEFAULT_TIMEOUT_MS).toBe(30_000);
    expect(DEFAULT_KEEP_ALIVE_TIMEOUT_MS).toBe(5_000);
    expect(DEFAULT_SHUTDOWN_TIMEOUT_MS).toBe(30_000);
    expect(METHODS_WITHOUT_BODY instanceof Set).toBe(true);
    expect(METHODS_WITHOUT_BODY.size).toBe(4);
    expect([...METHODS_WITHOUT_BODY].sort()).toEqual(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
    expect(DEFAULT_BODY_LIMIT).toBe(1024 * 1024);
    const profiles: readonly [unknown, string][] = [
      [NodeProfile, 'node'],
      [BunProfile, 'bun'],
      [DenoProfile, 'deno'],
      [DenoDeployProfile, 'deno-deploy'],
      [EdgeProfile, 'edge'],
      [CloudflareProfile, 'cloudflare-workers'],
      [VercelEdgeProfile, 'vercel-edge'],
      [LambdaProfile, 'node'],
    ];
    for (const [profile, runtime] of profiles) {
      expect(typeof profile).toBe('object');
      expect(profile).not.toBeNull();
      expect(Object.keys(profile as object).sort()).toEqual(['capabilities', 'runtime']);
      expect((profile as { runtime: string }).runtime).toBe(runtime);
      expect(typeof (profile as { capabilities: unknown }).capabilities).toBe('object');
    }
    expect(LambdaProfile).toBe(NodeProfile);
    expect(capabilityProfileFor('bun')).toEqual(BunProfile);
    expect(Object.keys(NodeProfile.capabilities).sort()).toEqual([
      'cryptoSubtle',
      'denoMemory',
      'diagnosticsChannel',
      'eventLoopDelay',
      'fetch',
      'fileSystem',
      'highResMonotonicClock',
      'http2',
      'jscProfiler',
      'nativeOtelEnv',
      'nodeStreams',
      'rawRequestTarget',
      'secureServing',
      'v8Profiler',
      'webSocket',
      'webStreams',
    ]);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('excludes workers and sharedArrayBuffer from RuntimeCapabilities', () => {
    const caps = NodeProfile.capabilities;
    // @ts-expect-error workers was removed from RuntimeCapabilities
    const _w = caps.workers;
    // @ts-expect-error sharedArrayBuffer was removed from RuntimeCapabilities
    const _s = caps.sharedArrayBuffer;
    expect(_w).toBeUndefined();
    expect(_s).toBeUndefined();
    expect('workers' in caps).toBe(false);
    expect('sharedArrayBuffer' in caps).toBe(false);
  });
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [
      AxCaptureFn,
      AxCaptureProvider,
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
