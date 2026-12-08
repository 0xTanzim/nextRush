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
    typeof (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime !== 'undefined' ||
    (typeof process !== 'undefined' &&
      typeof process.env === 'object' &&
      process.env.VERCEL_REGION !== undefined)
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
    } catch (err) {
      void err;
    }
    return 'deno';
  }

  if (isCloudflareWorkers()) return 'cloudflare-workers';

  if (typeof (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime !== 'undefined') {
    return 'vercel-edge';
  }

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
function buildCaps(
  nodeStreams: boolean,
  fileSystem: boolean,
  workers: boolean,
  secureServing: boolean,
  http2: boolean,
  rawRequestTarget: boolean,
  mask: number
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
    sharedArrayBuffer: (mask & 1) !== 0,
    diagnosticsChannel: (mask & 2) !== 0,
    eventLoopDelay: (mask & 4) !== 0,
    v8Profiler: (mask & 8) !== 0,
    jscProfiler: (mask & 16) !== 0,
    denoMemory: (mask & 32) !== 0,
    nativeOtelEnv: (mask & 64) !== 0,
    highResMonotonicClock: (mask & 128) !== 0,
  };
}

export function capabilitiesFor(runtime: Runtime): RuntimeCapabilities {
  switch (runtime) {
    case 'node':
      return buildCaps(true, true, true, true, true, true, 1 | 2 | 4 | 8 | 128);
    case 'bun':
      return buildCaps(true, true, true, true, false, false, 1 | 2 | 16 | 128);
    case 'deno':
      return buildCaps(false, true, true, true, true, true, 1 | 2 | 8 | 32 | 64 | 128);
    case 'deno-deploy':
      return buildCaps(false, false, false, false, false, false, 64);
    case 'cloudflare-workers':
    case 'vercel-edge':
    case 'edge':
      return buildCaps(false, false, false, false, false, false, 0);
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
