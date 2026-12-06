import type { PlatformId, Runtime, RuntimeCapabilities, RuntimeInfo } from '@nextrush/types';

function isCloudflareWorkers(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.userAgent === 'string' &&
    navigator.userAgent.includes('Cloudflare-Workers')
  );
}

function isVercelEdge(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.env === 'object' &&
    process.env.VERCEL_REGION !== undefined
  );
}

export function detectRuntime(): Runtime {
  if ('Bun' in globalThis) return 'bun';

  if ('Deno' in globalThis) {
    try {
      const deno = (
        globalThis as { Deno?: { env?: { get?: (key: string) => string | undefined } } }
      ).Deno;
      if (deno?.env?.get?.('DENO_DEPLOYMENT_ID')) return 'deno-deploy';
    } catch {
      // Env access may throw in sandboxed contexts — fall through to 'deno'
    }
    return 'deno';
  }

  if (isCloudflareWorkers()) return 'cloudflare-workers';

  if (typeof process !== 'undefined' && typeof process.versions.node === 'string') {
    return 'node';
  }

  if (isVercelEdge()) return 'vercel-edge';

  if ('Request' in globalThis && 'Response' in globalThis) {
    return 'edge';
  }

  return 'unknown';
}

let cachedRuntime: Runtime | undefined;

let cachedEdgeInfo: EdgeRuntimeInfo | undefined;

let cachedPlatformInfo: PlatformInfo | undefined;

let cachedRuntimePlatform: readonly [Runtime, PlatformId | undefined] | undefined;

export function getRuntime(): Runtime {
  cachedRuntime ??= detectRuntime();
  return cachedRuntime;
}

export function getRuntimeVersion(): string | undefined {
  const runtime = getRuntime();

  switch (runtime) {
    case 'node':
      return typeof process !== 'undefined' ? process.versions.node : undefined;

    case 'bun': {
      const bun = (globalThis as unknown as Record<string, { version: string } | undefined>).Bun;
      return bun?.version;
    }

    case 'deno':
    case 'deno-deploy': {
      const deno = (globalThis as unknown as Record<string, { version: { deno: string } } | undefined>)
        .Deno;
      return deno?.version.deno;
    }

    default:
      return undefined;
  }
}

export function getRuntimeCapabilities(): RuntimeCapabilities {
  return capabilitiesFor(getRuntime());
}

/**
 * Probe the current environment's Web-platform capabilities.
 *
 * @remarks
 * Used as the capability answer for `'unknown'`/future runtimes (audit R-3):
 * instead of reporting an all-`false` matrix — which would make the framework
 * disable features a capable-but-unrecognized runtime actually supports — we
 * feature-detect the relevant globals. `nodeStreams`/`fileSystem` cannot be
 * probed without importing `node:*`, so they stay conservative (`false`).
 */
function probeCapabilities(): RuntimeCapabilities {
  const g = globalThis as {
    fetch?: unknown;
    ReadableStream?: unknown;
    WebSocket?: unknown;
    crypto?: { subtle?: unknown } | null;
    Worker?: unknown;
    SharedArrayBuffer?: unknown;
    performance?: { now?: unknown } | null;
  };
  return {
    nodeStreams: false,
    webStreams: typeof g.ReadableStream !== 'undefined',
    fileSystem: false,
    webSocket: typeof g.WebSocket !== 'undefined',
    fetch: typeof g.fetch === 'function',
    cryptoSubtle: typeof g.crypto === 'object' && g.crypto !== null && 'subtle' in g.crypto,
    workers: typeof g.Worker !== 'undefined',
    secureServing: false,
    http2: false,
    rawRequestTarget: false,
    sharedArrayBuffer: typeof g.SharedArrayBuffer === 'function',
    diagnosticsChannel: false,
    eventLoopDelay: false,
    v8Profiler: false,
    jscProfiler: false,
    denoMemory: false,
    nativeOtelEnv: false,
    highResMonotonicClock:
      typeof g.performance === 'object' &&
      g.performance !== null &&
      typeof g.performance.now === 'function',
  };
}

/**
 * Resolve the capability matrix for a given runtime.
 *
 * @remarks
 * Extracted from {@link getRuntimeCapabilities} so it is pure and unit-testable
 * (audit R-3). Known runtimes use a curated matrix; `'unknown'` (and any future
 * runtime that falls through) is answered by {@link probeCapabilities} rather
 * than a blanket all-`false`.
 *
 * @param runtime - The runtime to describe.
 * @returns The capability matrix for that runtime.
 */
interface ExtraCaps {
  sharedArrayBuffer: boolean;
  diagnosticsChannel: boolean;
  eventLoopDelay: boolean;
  v8Profiler: boolean;
  jscProfiler: boolean;
  denoMemory: boolean;
  nativeOtelEnv: boolean;
  highResMonotonicClock: boolean;
}

const EDGE_EXTRA_CAPS: ExtraCaps = {
  sharedArrayBuffer: false,
  diagnosticsChannel: false,
  eventLoopDelay: false,
  v8Profiler: false,
  jscProfiler: false,
  denoMemory: false,
  nativeOtelEnv: false,
  highResMonotonicClock: false,
};

function buildCaps(
  nodeStreams: boolean,
  fileSystem: boolean,
  workers: boolean,
  secureServing: boolean,
  http2: boolean,
  rawRequestTarget: boolean,
  extra: ExtraCaps
): RuntimeCapabilities {
  return {
    nodeStreams,
    webStreams: true,
    fileSystem,
    webSocket: true,
    fetch: true,
    cryptoSubtle: true,
    workers,
    secureServing,
    http2,
    rawRequestTarget,
    sharedArrayBuffer: extra.sharedArrayBuffer,
    diagnosticsChannel: extra.diagnosticsChannel,
    eventLoopDelay: extra.eventLoopDelay,
    v8Profiler: extra.v8Profiler,
    jscProfiler: extra.jscProfiler,
    denoMemory: extra.denoMemory,
    nativeOtelEnv: extra.nativeOtelEnv,
    highResMonotonicClock: extra.highResMonotonicClock,
  };
}

export function capabilitiesFor(runtime: Runtime): RuntimeCapabilities {
  switch (runtime) {
    case 'node':
      return buildCaps(true, true, true, true, true, true, {
        sharedArrayBuffer: true,
        diagnosticsChannel: true,
        eventLoopDelay: true,
        v8Profiler: true,
        jscProfiler: false,
        denoMemory: false,
        nativeOtelEnv: false,
        highResMonotonicClock: true,
      });
    case 'bun':
      return buildCaps(true, true, true, true, false, false, {
        sharedArrayBuffer: true,
        diagnosticsChannel: true,
        eventLoopDelay: false,
        v8Profiler: false,
        jscProfiler: true,
        denoMemory: false,
        nativeOtelEnv: false,
        highResMonotonicClock: true,
      });
    case 'deno':
      return buildCaps(false, true, true, true, true, true, {
        sharedArrayBuffer: true,
        diagnosticsChannel: true,
        eventLoopDelay: false,
        v8Profiler: true,
        jscProfiler: false,
        denoMemory: true,
        nativeOtelEnv: true,
        highResMonotonicClock: true,
      });
    case 'deno-deploy':
      return buildCaps(false, false, false, false, false, false, {
        ...EDGE_EXTRA_CAPS,
        nativeOtelEnv: true,
      });
    case 'cloudflare-workers':
    case 'vercel-edge':
    case 'edge':
      return buildCaps(false, false, false, false, false, false, EDGE_EXTRA_CAPS);
    default:
      return probeCapabilities();
  }
}

export function getRuntimeInfo(): RuntimeInfo {
  return {
    runtime: getRuntime(),
    version: getRuntimeVersion(),
    capabilities: getRuntimeCapabilities(),
  };
}

export function isRuntime(runtime: Runtime): boolean {
  return getRuntime() === runtime;
}

export function isNode(): boolean {
  return isRuntime('node');
}

export function isBun(): boolean {
  return isRuntime('bun');
}

export function isDeno(): boolean {
  return isRuntime('deno');
}

/**
 * Check if running on an edge runtime
 *
 * @remarks
 * Returns true for Cloudflare Workers, Vercel Edge, and generic edge runtimes.
 */
export function isEdge(): boolean {
  const runtime = getRuntime();
  // capability-exempt: detection helper (adapter selection / "which platform"), not a capability decision.
  return runtime === 'cloudflare-workers' || runtime === 'vercel-edge' || runtime === 'edge';
}

/**
 * Reset the cached runtime (for testing)
 * @internal
 */
export function resetRuntimeCache(): void {
  cachedRuntime = undefined;
  cachedEdgeInfo = undefined;
  cachedPlatformInfo = undefined;
  cachedRuntimePlatform = undefined;
}

export function getRuntimePlatform(): readonly [Runtime, PlatformId | undefined] {
  return (cachedRuntimePlatform ??= [getRuntime(), detectPlatform().platform]);
}

export interface EdgeRuntimeInfo {
  runtime: Runtime;
  isCloudflare: boolean;
  isVercel: boolean;
  isNetlify: boolean;
  isGenericEdge: boolean;
}

/**
 * Detect the specific edge runtime platform.
 *
 * Provides more granular information than `detectRuntime()` for edge runtimes,
 * including platform-specific flags (Cloudflare, Vercel, Netlify).
 *
 * Result is cached after first call.
 *
 * @returns Detailed edge runtime info with platform flags
 */
export function detectEdgeRuntime(): EdgeRuntimeInfo {
  if (cachedEdgeInfo !== undefined) return cachedEdgeInfo;
  const isCloudflare = isCloudflareWorkers();
  const isVercel = !isCloudflare && isVercelEdge();
  const isNetlify =
    !isCloudflare &&
    !isVercel &&
    'Deno' in globalThis &&
    typeof process !== 'undefined' &&
    typeof process.env === 'object' &&
    process.env.NETLIFY === 'true';
  return (cachedEdgeInfo = {
    runtime: isCloudflare ? 'cloudflare-workers' : isVercel ? 'vercel-edge' : 'edge',
    isCloudflare,
    isVercel,
    isNetlify,
    isGenericEdge: !isCloudflare && !isVercel && !isNetlify,
  });
}

/**
 * Detected named deployment platform, or `undefined` when none is recognized.
 *
 * @see RFC-026
 */
export interface PlatformInfo {
  platform: PlatformId | undefined;
}

/**
 * Detect the named serverless/edge deployment platform, independent of
 * {@link Runtime}.
 *
 * @remarks
 * Deliberately reuses {@link detectEdgeRuntime}'s exact three named-platform
 * branches (Cloudflare/Vercel/Netlify) rather than adding a fourth detection
 * path — this is the *platform* dimension of the same probe, not a new one.
 * Serverless platforms (Lambda, GCF, Azure) are never detected here: each
 * Tier-1 serverless handler already knows its own platform identity and
 * passes it through explicitly (see `@nextrush/adapter-serverless`) — no
 * heuristic is needed or attempted for them.
 *
 * Result is cached after first call, mirroring {@link detectEdgeRuntime}.
 *
 * @returns The detected platform, or `undefined` if none of the three named
 *   edge platforms (or an explicitly-passed serverless platform) applies.
 */
export function detectPlatform(): PlatformInfo {
  if (cachedPlatformInfo !== undefined) return cachedPlatformInfo;
  const edge = detectEdgeRuntime();
  return (cachedPlatformInfo = {
    platform: edge.isCloudflare
      ? 'cloudflare-workers'
      : edge.isVercel
        ? 'vercel-edge'
        : edge.isNetlify
          ? 'netlify-edge'
          : undefined,
  });
}
