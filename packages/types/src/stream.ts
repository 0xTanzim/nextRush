export interface SSEEvent {
  data: unknown;
  event?: string;
  id?: string;
  retry?: number;
}

export interface BaseStreamWriter {
  readonly aborted: boolean;
  readonly signal: AbortSignal;
  onAbort(fn: () => void): void;
}

export type StreamSource<T> = AsyncIterable<T> | ReadableStream<T>;

export interface TextStreamWriter extends BaseStreamWriter {
  write(chunk: string | Uint8Array): Promise<void>;
  consume(source: StreamSource<string | Uint8Array>): Promise<void>;
}

export interface StreamOptions {
  /** @default 65536 */
  highWaterMark?: number;
  flushHeaders?: boolean;
}

export interface SSEStreamOptions extends StreamOptions {
  heartbeatMs?: number;
  /** @default 'keep-alive' */
  heartbeatComment?: string;
}

export interface SSEConsumeOptions {
  /** @default 'chunks' */
  mode?: 'chunks' | 'events';
}

export interface SSEStreamWriter extends BaseStreamWriter {
  readonly lastEventId: string | undefined;
  write(event: SSEEvent): Promise<void>;
  comment(text?: string): Promise<void>;
  writeBatch(events: readonly SSEEvent[]): Promise<void>;
  consume(source: StreamSource<string | Uint8Array>, options?: { mode?: 'chunks' }): Promise<void>;
  consume(source: StreamSource<SSEEvent>, options: { mode: 'events' }): Promise<void>;
}

export interface NDJSONStreamWriter extends BaseStreamWriter {
  write(value: unknown): Promise<void>;
  writeBatch(values: readonly unknown[]): Promise<void>;
  consume(source: StreamSource<unknown>): Promise<void>;
}

export type StreamRun<W extends BaseStreamWriter> = (writer: W) => void | Promise<void>;
