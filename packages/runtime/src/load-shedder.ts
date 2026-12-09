export interface LoadSheddingOptions {
  /** Event-loop delay threshold in milliseconds before shedding with 503. @default 50 */
  maxEventLoopDelayMs?: number;
  /** Fraction of total host RAM (`rss / totalMemBytes`) above which to shed. @default undefined */
  maxRssRatio?: number;
  /** Request paths always allowed through during overload. @default ['/livez', '/readyz', '/startupz'] */
  bypassPaths?: readonly string[];
  onShed?: (rawUrl: string, reason: 'eld' | 'rss') => void;
}

export interface LoadShedder {
  readonly stop: () => void;
  readonly sheds: (rawUrl: string) => boolean;
}

export const SERVICE_UNAVAILABLE_JSON = '{"error":"Service Unavailable"}';

let serviceUnavailableInit: ResponseInit | undefined;

export function createServiceUnavailableResponse(): Response {
  serviceUnavailableInit ??= {
    status: 503,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': '1',
    },
  };
  return new Response(SERVICE_UNAVAILABLE_JSON, serviceUnavailableInit);
}

export function createLoadShedder(
  cfg: boolean | LoadSheddingOptions | undefined,
  totalMemBytes?: number
): LoadShedder | undefined {
  if (!cfg) return undefined;
  const opts = cfg === true ? {} : cfg;
  const maxDelay = opts.maxEventLoopDelayMs ?? 50;
  const bypass = new Set(opts.bypassPaths ?? ['/livez', '/readyz', '/startupz']);
  const memCap = opts.maxRssRatio && totalMemBytes ? totalMemBytes * opts.maxRssRatio : 0;
  const onShed = opts.onShed;

  let expectedAt = performance.now() + 25;
  let overloaded = false;
  const timer = setInterval(() => {
    const now = performance.now();
    overloaded = now - expectedAt > maxDelay;
    expectedAt = now + 25;
  }, 25);
  (timer as { unref?: () => void }).unref?.();

  const proc = (globalThis as { process?: { memoryUsage?: () => { rss: number } } }).process;

  return {
    stop(): void {
      clearInterval(timer);
    },
    sheds(rawUrl: string): boolean {
      const q = rawUrl.indexOf('?');
      if (bypass.has(q === -1 ? rawUrl : rawUrl.slice(0, q))) return false;
      if (overloaded || performance.now() - expectedAt > maxDelay) {
        onShed?.(rawUrl, 'eld');
        return true;
      }
      if (memCap > 0 && (proc?.memoryUsage?.().rss ?? 0) > memCap) {
        onShed?.(rawUrl, 'rss');
        return true;
      }
      return false;
    },
  };
}
