import type { FetchHandler } from '@nextrush/adapter-edge';
import { drainTrackedWaitUntils, ServerlessWaitTracker } from './adapter';
import {
  collectResponseHeaders,
  isCompressedContentEncoding,
  isTextualContentType,
} from './mappers/_shared';

export interface PlatformResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly cookies: string[];
  readonly body: string | Uint8Array;
}

export async function dispatchToPlatformResponse(
  engine: FetchHandler,
  request: Request,
  platformCtx: unknown,
  waitUntilTimeoutMs?: number,
  platformPeerIp = ''
): Promise<PlatformResponse> {
  const tracker = new ServerlessWaitTracker();
  const response = await engine(request, tracker, platformPeerIp);
  const out = await toPlatformResponse(response);
  const tasks = tracker.tracked;
  if (tasks !== undefined && tasks.length > 0) {
    return drainTrackedWaitUntils(out, tasks, platformCtx, waitUntilTimeoutMs);
  }
  return out;
}

async function toPlatformResponse(response: Response): Promise<PlatformResponse> {
  const { headers, cookies } = collectResponseHeaders(response);
  return {
    status: response.status,
    headers,
    cookies,
    body: await readPlatformBody(response),
  };
}

async function readPlatformBody(response: Response): Promise<string | Uint8Array> {
  if (response.body === null) return '';
  const contentType = response.headers.get('content-type') ?? '';
  const contentEncoding = response.headers.get('content-encoding');
  if (isTextualContentType(contentType) && !isCompressedContentEncoding(contentEncoding)) {
    return response.text();
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return bytes.length === 0 ? '' : bytes;
}
