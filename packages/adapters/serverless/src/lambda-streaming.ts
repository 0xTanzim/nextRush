import type { Application } from '@nextrush/core';
import { createFetchHandler as createEdgeFetchHandler } from '@nextrush/adapter-edge';
import { drainTrackedWaitUntils, ServerlessWaitTracker } from './adapter';
import {
  collectResponseHeaders,
  readV2PlatformSourceIp,
  v2ToRequest,
  type ApiGatewayV2Event,
} from './mappers/_v2';
import type { AppSource, ServerlessHandlerOptions } from './types';

export interface LambdaResponseStream {
  write(chunk: Uint8Array | string): boolean | undefined;
  end(): void;
  once?(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
}

export interface LambdaStreamMetadata {
  statusCode: number;
  headers?: Record<string, string>;
  cookies?: string[];
}

export interface AwsLambdaStreaming {
  streamifyResponse<H>(handler: H): H;
  HttpResponseStream: {
    from(stream: LambdaResponseStream, metadata: LambdaStreamMetadata): LambdaResponseStream;
  };
}

export type StreamingLambdaHandler = (
  event: ApiGatewayV2Event,
  responseStream: LambdaResponseStream,
  context?: unknown,
) => Promise<void>;

function getAwsLambda(): AwsLambdaStreaming | undefined {
  return (globalThis as unknown as { awslambda?: AwsLambdaStreaming }).awslambda;
}

export function createLambdaStreamingHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {},
): StreamingLambdaHandler {
  const engine = createEdgeFetchHandler(app, {
    platform: 'lambda',
    cloudflare: false,
    requirePlatformPeerIp: true,
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  const inner: StreamingLambdaHandler = async (event, responseStream, context) => {
    if (context && typeof context === 'object') {
      (context as { callbackWaitsForEmptyEventLoop?: boolean }).callbackWaitsForEmptyEventLoop = false;
    }
    const tracker = new ServerlessWaitTracker();
    try {
      const response = await engine(
        v2ToRequest(event),
        tracker,
        readV2PlatformSourceIp(event)
      );

      const { headers, cookies } = collectResponseHeaders(response);
      const metadata: LambdaStreamMetadata = {
        statusCode: response.status,
        headers,
        ...(cookies.length > 0 ? { cookies } : {}),
      };

      const aws = getAwsLambda();
      const out = aws !== undefined ? aws.HttpResponseStream.from(responseStream, metadata) : responseStream;

      if (response.body !== null) {
        const reader = response.body.getReader();
        const streamState = { failed: false, closed: false };
        const onClosed = (): void => {
          streamState.closed = true;
          void reader.cancel().catch((): undefined => undefined);
        };
        out.once?.('close', onClosed);
        out.once?.('error', onClosed);
        try {
          for (;;) {
            if (streamState.closed) break;
            const { done, value } = await reader.read();
            if (done) break;
            const canContinue = out.write(value);
            if (canContinue === false && typeof out.once === 'function') {
              await new Promise<void>((resolve) => {
                let settled = false;
                const finish = (): void => {
                  if (settled) return;
                  settled = true;
                  out.off?.('drain', finish);
                  out.off?.('close', onAbort);
                  out.off?.('error', onAbort);
                  resolve();
                };
                const onAbort = (): void => {
                  streamState.closed = true;
                  finish();
                };
                out.once?.('drain', finish);
                out.once?.('close', onAbort);
                out.once?.('error', onAbort);
              });
            }
          }
        } catch (err) {
          streamState.failed = true;
          throw err;
        } finally {
          out.off?.('close', onClosed);
          out.off?.('error', onClosed);
          if (streamState.failed || streamState.closed) {
            await reader.cancel().catch((): undefined => undefined);
          }
          reader.releaseLock();
        }
      }
      out.end();
    } finally {
      const trackedTasks = tracker.tracked;
      if (trackedTasks !== undefined && trackedTasks.length > 0) {
        await drainTrackedWaitUntils(undefined, trackedTasks, context, options.waitUntilTimeout);
      }
    }
  };

  const aws = getAwsLambda();
  return aws !== undefined ? aws.streamifyResponse(inner) : inner;
}
