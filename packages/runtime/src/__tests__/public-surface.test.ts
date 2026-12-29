import { describe, expect, expectTypeOf, it } from 'vitest';
import * as coreApi from '../core';
import * as serverApi from '../server';
import * as webApi from '../web';
import {
  BunProfile,
  CloudflareProfile,
  DEFAULT_BODY_LIMIT,
  DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  DenoDeployProfile,
  DenoProfile,
  EdgeProfile,
  LambdaProfile,
  METHODS_WITHOUT_BODY,
  NodeProfile,
  VercelEdgeProfile,
  capabilityProfileFor,
} from '../core';
import {
  DEFAULT_UNIVERSAL_TIMEOUT_MS,
  SlimWebContext,
  UniversalWebContext,
  WebBodyTransport,
  WebContextBase,
  createUniversalFetchHandler,
  toFetchHandler,
} from '../web';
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
  DispatchSettleHooks,
  DispatchSink,
  EdgeRuntimeInfo,
  HeaderLookup,
  HeaderWriter,
  ProxyTrust,
  ResolvedResponseArgs,
  Runtime,
  RuntimeCapabilities,
  RuntimeInfo,
  SettleContext,
} from '../core';
import type {
  GracefulShutdownOptions,
  LoadShedder,
  LoadSheddingOptions,
  ServerStartErrorCode,
} from '../server';
import type {
  UniversalContextOptions,
  UniversalExecutionContext,
  UniversalFetchOptions,
  WebRunnerApp,
  WebRunnerContext,
  WebRunnerOptions,
} from '../web';

describe('Public API surface (runtime 3-subpath exports)', () => {
  it('exports the intended symbols across ./core, ./server, and ./web without cross-leakage', () => {
    const coreExports = Object.keys(coreApi).sort();
    const serverExports = Object.keys(serverApi).sort();
    const webExports = Object.keys(webApi).sort();

    expect(coreExports).toContain('ResponseState');
    expect(coreExports).toContain('OutgoingResponse');
    expect(coreExports).toContain('settleDispatch');
    expect(coreExports).toContain('BodyTransport');
    expect(coreExports).toContain('AbstractBodySource');
    expect(coreExports).toContain('DeadlineScheduler');
    expect(coreExports).toContain('createBootGate');
    expect(coreExports).toContain('SNAPSHOT_RESPONSE_HEADERS_KEY');

    // ./core must not export ./server or ./web symbols
    expect(coreExports).not.toContain('createLoadShedder');
    expect(coreExports).not.toContain('wireGracefulShutdown');
    expect(coreExports).not.toContain('ServerStartError');
    expect(coreExports).not.toContain('SlimWebContext');
    expect(coreExports).not.toContain('WebContextBase');
    expect(coreExports).not.toContain('WebBodyTransport');
    expect(coreExports).not.toContain('toFetchHandler');
    expect(coreExports).not.toContain('createWebRunner');

    expect(serverExports).toEqual(
      [
        'SERVICE_UNAVAILABLE_JSON',
        'ServerStartError',
        'createLoadShedder',
        'createServerErrorHandler',
        'createServiceUnavailableResponse',
        'drainAndCloseServer',
        'extractLoadShedPath',
        'normalizeStartupError',
        'wireGracefulShutdown',
        'wrapWithLoadShedder',
      ].sort()
    );

    expect(webExports).toEqual(
      [
        'DEFAULT_UNIVERSAL_TIMEOUT_MS',
        'EMPTY_WAIT_UNTIL_PROMISES',
        'SETTLE_TURNS',
        'SlimWebContext',
        'UniversalWebContext',
        'WebBodySource',
        'WebBodyTransport',
        'WebContextBase',
        'WebResponseBuilder',
        'buildNativeRouteTable',
        'createNativeRouteHandler',
        'createUniversalFetchHandler',
        'createUniversalWebContext',
        'createWebBodySource',
        'createWebBodyTransport',
        'createWebRunner',
        'drainTrackedPromises',
        'isNativeRouteEligible',
        'jsonErrorResponse',
        'resolveGlobalWaitUntilContext',
        'toFetchHandler',
        'trackBackgroundPromise',
      ].sort()
    );

    expect(SlimWebContext).toBe(WebContextBase);
    expect(typeof WebBodyTransport).toBe('function');
    expect(typeof toFetchHandler).toBe('function');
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

  it('the type-only surface stays importable from ./core, ./server, and ./web', () => {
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
      SettleContext,
      DispatchSink<SettleContext, void>,
      DispatchSettleHooks<SettleContext, void>,
      ServerStartErrorCode,
      LoadShedder,
      LoadSheddingOptions,
      GracefulShutdownOptions,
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
