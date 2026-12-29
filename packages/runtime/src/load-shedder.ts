import { HttpError, toErrorEnvelope } from '@nextrush/errors';
import { JSON_CONTENT_TYPE, SERVICE_UNAVAILABLE_JSON } from './response-state';

export { SERVICE_UNAVAILABLE_JSON };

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

export function extractLoadShedPath(rawUrl: string): string {
  const schemeEnd = rawUrl.indexOf('://');
  if (schemeEnd === -1) return rawUrl.length === 0 ? '/' : rawUrl;
  const slash = rawUrl.indexOf('/', schemeEnd + 3);
  return slash === -1 ? '/' : rawUrl.slice(slash);
}

function hasBypassPath(bypass: readonly string[], rawUrl: string, end: number): boolean {
  for (let j = 0; j < bypass.length; j++) {
    const path = bypass[j]!;
    if (path.length !== end) continue;
    let i = 0;
    while (i < end && path.charCodeAt(i) === rawUrl.charCodeAt(i)) i += 1;
    if (i === end) return true;
  }
  return false;
}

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
  const bypass = Array.from(new Set(opts.bypassPaths ?? ['/livez', '/readyz', '/startupz']));
  const memCap = opts.maxRssRatio && totalMemBytes ? totalMemBytes * opts.maxRssRatio : 0;
  const onShed = opts.onShed;
  const proc = (globalThis as { process?: { memoryUsage?: () => { rss: number } } }).process;

  let expectedAt = performance.now() + 25;
  let overloaded = false;
  let rssOverloaded = memCap > 0 && (proc?.memoryUsage?.().rss ?? 0) > memCap;
  const timer = setInterval(() => {
    const now = performance.now();
    overloaded = now - expectedAt > maxDelay;
    expectedAt = now + 25;
    if (memCap > 0) {
      rssOverloaded = (proc?.memoryUsage?.().rss ?? 0) > memCap;
    }
  }, 25);
  (timer as { unref?: () => void }).unref?.();

  return {
    stop(): void {
      clearInterval(timer);
    },
    sheds(rawUrl: string): boolean {
      const q = rawUrl.indexOf('?');
      if (hasBypassPath(bypass, rawUrl, q === -1 ? rawUrl.length : q)) return false;
      if (overloaded || performance.now() - expectedAt > maxDelay) {
        onShed?.(rawUrl, 'eld');
        return true;
      }
      if (rssOverloaded) {
        onShed?.(rawUrl, 'rss');
        return true;
      }
      return false;
    },
  };
}

export function wrapWithLoadShedder<TExtra>(
  base: (request: Request, extra?: TExtra) => Response | Promise<Response>,
  shedder: LoadShedder | undefined
): (request: Request, extra?: TExtra) => Response | Promise<Response> {
  if (shedder === undefined) return base;
  return (request, extra) => {
    if (shedder.sheds(extractLoadShedPath(request.url))) {
      return createServiceUnavailableResponse();
    }
    return base(request, extra);
  };
}

export function createServerErrorHandler(
  logger: { error(...args: unknown[]): void },
  onError?: (error: Error) => void
): (error: unknown) => Response {
  return (error: unknown): Response => {
    if (onError) {
      onError(error as Error);
    } else {
      logger.error('Server error:', error);
    }
    const body = JSON.stringify(
      toErrorEnvelope(new HttpError(500, 'Internal Server Error', { expose: true }))
    );
    return new Response(body, { status: 500, headers: { 'Content-Type': JSON_CONTENT_TYPE } });
  };
}
