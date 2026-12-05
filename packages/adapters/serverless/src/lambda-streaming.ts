/**
 * @nextrush/adapter-serverless - AWS Lambda Function URL response STREAMING (5a.1).
 *
 * The buffered `createLambdaHandler` returns a v2 result whose `body` is the full
 * response (a streamed body is collected first). Lambda Function URLs also support
 * *true* streaming via `awslambda.streamifyResponse`, where the handler writes
 * bytes to a `responseStream` as they are produced — lower TTFB, unbounded body.
 *
 * `awslambda` is a runtime-injected global (not importable), so it is read from
 * `globalThis` and used only when present; locally/in tests the inner handler is
 * driven directly with a `responseStream` stub.
 *
 * ```ts
 * import { createLambdaStreamingHandler } from '@nextrush/adapter-serverless';
 * export const handler = createLambdaStreamingHandler(app); // Function URL, RESPONSE_STREAM mode
 * ```
 *
 * @packageDocumentation
 */

import type { Application } from '@nextrush/core';
import { createFetchHandler as createEdgeFetchHandler } from '@nextrush/adapter-edge';
import { collectResponseHeaders, v2ToRequest, type ApiGatewayV2Event } from './mappers/_v2';
import type { AppSource, ServerlessHandlerOptions } from './types';

/** Minimal writable surface of the Lambda-provided response stream. */
export interface LambdaResponseStream {
  write(chunk: Uint8Array | string): boolean | undefined;
  end(): void;
  once?(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
}

/** The status/header prelude written ahead of a streamed body. */
export interface LambdaStreamMetadata {
  statusCode: number;
  headers?: Record<string, string>;
  cookies?: string[];
}

/** The subset of the `awslambda` runtime global this handler uses. */
export interface AwsLambdaStreaming {
  streamifyResponse<H>(handler: H): H;
  HttpResponseStream: {
    from(stream: LambdaResponseStream, metadata: LambdaStreamMetadata): LambdaResponseStream;
  };
}

/** A Lambda Function URL streaming handler `(event, responseStream, context?)`. */
export type StreamingLambdaHandler = (
  event: ApiGatewayV2Event,
  responseStream: LambdaResponseStream,
  context?: unknown,
) => Promise<void>;

/** Read the Lambda-injected `awslambda` global, if the runtime provides it. */
function getAwsLambda(): AwsLambdaStreaming | undefined {
  return (globalThis as unknown as { awslambda?: AwsLambdaStreaming }).awslambda;
}

/**
 * Create a **streaming** AWS Lambda Function URL handler for a NextRush app.
 *
 * Runs the shared `Context` pipeline, then writes the response body to the
 * Lambda `responseStream` chunk-by-chunk (no buffering) with the status/headers
 * sent as the metadata prelude. Wrapped with `awslambda.streamifyResponse` when
 * the runtime global is present.
 *
 * @param app - The NextRush application.
 * @param options - Optional Tier-2 tuning ({@link ServerlessHandlerOptions}).
 * @returns The streaming handler (streamify-wrapped on real Lambda).
 *
 * @see {@link createLambdaHandler} for the buffered (non-streaming) handler —
 * use that one unless you specifically need true Function URL response streaming.
 */
export function createLambdaStreamingHandler(
  app: AppSource<Application>,
  options: ServerlessHandlerOptions = {},
): StreamingLambdaHandler {
  const engine = createEdgeFetchHandler(
    app,
    options.timeout !== undefined ? { timeout: options.timeout } : {},
  );

  const inner: StreamingLambdaHandler = async (event, responseStream) => {
    const response = await engine(v2ToRequest(event));

    const { headers, cookies } = collectResponseHeaders(response);
    const metadata: LambdaStreamMetadata = {
      statusCode: response.status,
      headers,
      ...(cookies.length > 0 ? { cookies } : {}),
    };

    // On real Lambda, HttpResponseStream.from writes the metadata prelude and
    // returns the body-writable. Without the global (local/test), fall back to
    // the raw stream (metadata is carried out-of-band by the caller's stub).
    const aws = getAwsLambda();
    const out = aws !== undefined ? aws.HttpResponseStream.from(responseStream, metadata) : responseStream;

    if (response.body !== null) {
      const reader = response.body.getReader();
      let failed = false;
      let closed = false;
      const onClosed = (): void => {
        closed = true;
        void reader.cancel().catch((): undefined => undefined);
      };
      out.once?.('close', onClosed);
      out.once?.('error', onClosed);
      try {
        for (;;) {
          if (closed) break;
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
                closed = true;
                finish();
              };
              out.once?.('drain', finish);
              out.once?.('close', onAbort);
              out.once?.('error', onAbort);
            });
          }
        }
      } catch (err) {
        failed = true;
        throw err;
      } finally {
        out.off?.('close', onClosed);
        out.off?.('error', onClosed);
        if (failed || closed) {
          await reader.cancel().catch((): undefined => undefined);
        }
        reader.releaseLock();
      }
    }
    out.end();
  };

  const aws = getAwsLambda();
  return aws !== undefined ? aws.streamifyResponse(inner) : inner;
}
