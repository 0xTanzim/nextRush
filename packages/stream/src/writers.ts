import type {
  NDJSONStreamWriter,
  SSEConsumeOptions,
  SSEEvent,
  SSEStreamWriter,
  StreamSource,
  TextStreamWriter,
} from '@nextrush/types';
import { StreamAbortedError, StreamError } from './errors';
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
    let cleanupError: unknown;
    let hasCleanupError = false;
    let returnPromise: Promise<unknown> | undefined;
    const closeIterator = (): Promise<unknown> | undefined => {
      if (returnPromise !== undefined || iterator.return === undefined) {
        return returnPromise;
      }
      try {
        returnPromise = Promise.resolve(iterator.return(undefined));
      } catch (err) {
        returnPromise = Promise.reject(
          new StreamError('STREAM_CLEANUP_FAILED', 'Stream iterator cleanup failed.', { cause: err })
        );
      }
      return returnPromise;
    };
    const signal = this.controller.signal;
    let onAbort: (() => void) | undefined;
    let abortPromise: Promise<never> | undefined;
    if (!signal.aborted) {
      abortPromise = new Promise<never>((_, reject) => {
        onAbort = (): void => {
          closeIterator()?.catch((): undefined => undefined);
          reject(new StreamAbortedError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
      });
      abortPromise.catch((): undefined => undefined);
    }
    try {
      for (;;) {
        if (this.aborted) {
          throw new StreamAbortedError();
        }
        const nextPromise = Promise.resolve(iterator.next());
        nextPromise.catch((): undefined => undefined);
        const result: IteratorResult<unknown> =
          abortPromise !== undefined
            ? await Promise.race([nextPromise, abortPromise])
            : await nextPromise;
        if (result.done) {
          completed = true;
          break;
        }
        const p = this.write(this.mapChunk(result.value));
        if (p !== RESOLVED_VOID) await p;
      }
    } catch (err) {
      bodyError = err;
      hasBodyError = true;
    } finally {
      if (onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
      if (completed) {
        try {
          await this.onEnd();
        } catch (err) {
          cleanupError = err;
          hasCleanupError = true;
        }
      }
      const closing = closeIterator();
      if (closing !== undefined) {
        if (this.aborted) {
          closing.catch((): undefined => undefined);
        } else if (hasBodyError) {
          try {
            await Promise.race([closing, RESOLVED_VOID]);
          } catch (err) {
            cleanupError = err;
            hasCleanupError = true;
          }
        } else {
          try {
            await closing;
          } catch (err) {
            if (hasCleanupError) {
              cleanupError = new SuppressedError(err, cleanupError, 'Multiple cleanup errors during stream consume');
            } else {
              cleanupError = err;
              hasCleanupError = true;
            }
          }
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
