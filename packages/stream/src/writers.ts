import type {
  NDJSONStreamWriter,
  SSEConsumeOptions,
  SSEEvent,
  SSEStreamWriter,
  StreamSource,
  TextStreamWriter,
} from '@nextrush/types';
import { StreamAbortedError } from './errors';
import { formatSSE, formatSSEComment } from './sse-format';
import type { StreamController } from './stream-controller';

const RESOLVED_VOID: Promise<void> = Promise.resolve();

abstract class BaseWriter<T> {
  protected readonly controller: StreamController;

  constructor(controller: StreamController) {
    this.controller = controller;
  }

  get aborted(): boolean {
    return this.controller.aborted;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  onAbort(fn: () => void): void {
    this.controller.onAbort(fn);
  }

  abstract write(value: T): Promise<void>;

  protected abstract mapChunk(chunk: unknown): T;

  protected onEnd(): Promise<void> | void {
    return undefined;
  }

  async consume(source: StreamSource<unknown>): Promise<void> {
    const iterator = this.controller.normalize(source);
    let completed = false;
    let bodyError: unknown;
    let hasBodyError = false;
    try {
      for (;;) {
        const result: IteratorResult<unknown> = await iterator.next();
        if (result.done) {
          completed = true;
          return;
        }
        const p = this.write(this.mapChunk(result.value));
        if (p !== RESOLVED_VOID) await p;
      }
    } catch (err) {
      bodyError = err;
      hasBodyError = true;
    } finally {
      let cleanupError: unknown;
      let hasCleanupError = false;
      if (completed) {
        try {
          await this.onEnd();
        } catch (err) {
          cleanupError = err;
          hasCleanupError = true;
        }
      }
      if (iterator.return !== undefined) {
        try {
          await iterator.return(undefined);
        } catch (err) {
          if (hasCleanupError) {
            cleanupError = new SuppressedError(err, cleanupError, 'Multiple cleanup errors during stream consume');
          } else {
            cleanupError = err;
            hasCleanupError = true;
          }
        }
      }
      if (hasBodyError) {
        if (hasCleanupError) {
          throw new SuppressedError(cleanupError, bodyError, 'Stream cleanup failed after body error');
        }
        throw bodyError;
      }
      if (hasCleanupError) {
        throw cleanupError;
      }
    }
  }
}

export class TextWriter
  extends BaseWriter<string | Uint8Array>
  implements TextStreamWriter
{
  write(chunk: string | Uint8Array): Promise<void> {
    return typeof chunk === 'string'
      ? this.controller.enqueueText(chunk)
      : this.controller.enqueue(chunk);
  }

  protected mapChunk(chunk: unknown): string | Uint8Array {
    return chunk as string | Uint8Array;
  }
}

export class SSEWriter extends BaseWriter<SSEEvent> implements SSEStreamWriter {
  readonly lastEventId: string | undefined;
  private _decoder: TextDecoder | undefined;
  private _consumeEvents = false;

  constructor(controller: StreamController, lastEventId?: string) {
    super(controller);
    this.lastEventId = lastEventId;
  }

  write(event: SSEEvent): Promise<void> {
    return this.controller.enqueueText(formatSSE(event));
  }

  comment(text?: string): Promise<void> {
    return this.controller.enqueueText(formatSSEComment(text), 0, true);
  }

  writeBatch(events: readonly SSEEvent[]): Promise<void> {
    if (events.length === 0) {
      return this.aborted ? Promise.reject(new StreamAbortedError()) : RESOLVED_VOID;
    }
    let out = '';
    for (const event of events) {
      out += formatSSE(event);
    }
    return this.controller.enqueueText(out, events.length, false);
  }

  override consume(
    source: StreamSource<string | Uint8Array>,
    options?: { mode?: 'chunks' },
  ): Promise<void>;
  override consume(
    source: StreamSource<SSEEvent>,
    options: { mode: 'events' },
  ): Promise<void>;
  override consume(
    source: StreamSource<unknown>,
    options?: SSEConsumeOptions,
  ): Promise<void> {
    this._consumeEvents = options?.mode === 'events';
    return super.consume(source).finally(() => {
      this._consumeEvents = false;
    });
  }

  protected mapChunk(chunk: unknown): SSEEvent {
    if (this._consumeEvents) {
      return chunk as SSEEvent;
    }
    const data =
      chunk instanceof Uint8Array
        ? (this._decoder ??= new TextDecoder('utf-8')).decode(chunk, { stream: true })
        : (chunk as string);
    return { data };
  }

  protected override async onEnd(): Promise<void> {
    if (this._decoder !== undefined) {
      const tail = this._decoder.decode();
      this._decoder = undefined;
      if (tail.length > 0 && !this.aborted) {
        await this.write({ data: tail });
      }
    }
  }
}

export class NDJSONWriter extends BaseWriter<unknown> implements NDJSONStreamWriter {
  write(value: unknown): Promise<void> {
    return this.controller.enqueueText(`${JSON.stringify(value)}\n`);
  }

  writeBatch(values: readonly unknown[]): Promise<void> {
    if (values.length === 0) {
      return this.aborted ? Promise.reject(new StreamAbortedError()) : RESOLVED_VOID;
    }
    let out = '';
    for (const val of values) {
      out += `${JSON.stringify(val)}\n`;
    }
    return this.controller.enqueueText(out, values.length, false);
  }

  protected mapChunk(chunk: unknown): unknown {
    return chunk;
  }
}
