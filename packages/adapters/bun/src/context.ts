import { NextRushError } from '@nextrush/errors';
import { getClientIp, getRuntime, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import type { HttpMethod, ProxyTrust } from '@nextrush/types';
import { STREAM_SINK_KEY } from '@nextrush/stream/symbols';

let cachedBunStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const BUN_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedBunStreams !== undefined) return cachedBunStreams;
  const current = import('@nextrush/stream').then(
    (m) => {
      const runners = m as unknown as WebStreamRunners;
      if (cachedBunStreams === current) cachedBunStreams = runners;
      return runners;
    },
    (err: unknown) => {
      if (cachedBunStreams === current) cachedBunStreams = undefined;
      throw err;
    }
  );
  cachedBunStreams = current;
  return current;
};


const BUN_TEXT_ENCODER = new TextEncoder();
const BUN_RESOLVED_VOID: Promise<void> = Promise.resolve();

function createStreamAbortedError(): NextRushError {
  const err = new NextRushError('Cannot write to stream: client has disconnected.', {
    code: 'NR_STREAM_ABORTED',
    status: 499,
    severity: 'error',
    retryable: false,
    expose: true,
  });
  err.name = 'StreamAbortedError';
  return err;
}

interface BunDirectController {
  write(chunk: Uint8Array): number | Promise<number | undefined> | undefined;
  close(reason?: unknown): void;
}

export type BunIpState = [proxy: ProxyTrust, server: ReturnType<typeof Bun.serve>];

const IS_BUN = typeof Bun !== 'undefined';

export class BunContext extends WebContextBase {
  constructor(
    request: Request,
    clientIp?: string | (() => string),
    proxy: ProxyTrust = false,
    server?: ReturnType<typeof Bun.serve>,
    ipState?: BunIpState,
    maxBodySize?: number,
    knownMethod?: HttpMethod,
    knownPath?: string
  ) {
    const direct = clientIp ?? '';
    const ip: unknown =
      ipState ??
      (clientIp === undefined && server !== undefined
        ? [proxy, server]
        : proxy === false
          ? direct
          : () => getClientIp(request, typeof direct === 'string' ? direct : direct(), proxy));

    // WHY: Inline runtime literal when executing under native Bun avoids a cross-package call per request.
    super(
      request,
      ip,
      IS_BUN ? 'bun' : getRuntime(),
      BUN_STREAMS,
      undefined,
      maxBodySize,
      knownMethod,
      knownPath
    );
  }

  override get ip(): string {
    const cached = this._getCachedIp();
    if (cached !== undefined) return cached;
    const src = this._ipSource;
    if (Array.isArray(src)) {
      const tuple = src as unknown as BunIpState;
      const direct = tuple[1].requestIP(this._req)?.address ?? '';
      return this._setCachedIp(
        tuple[0] === false ? direct : getClientIp(this._req, direct, tuple[0])
      );
    }
    return this._setCachedIp(typeof src === 'string' ? src : (src as () => string)());
  }

  /** @internal */
  [STREAM_SINK_KEY](): unknown {
    if (!IS_BUN || this.sendStream !== BunContext.prototype.sendStream) return undefined;
    if (this.responded) return undefined;
    let ctrl: BunDirectController | undefined;
    let closed = false;
    let started = false;
    let sendPromise: Promise<void> | undefined;
    const MAX_PENDING_BYTES = 64 * 1024 * 1024;
    const PENDING_HIGH_WATER_BYTES = 1024 * 1024;
    const pendingChunks: Uint8Array[] = [];
    let waiterResolves: (() => void)[] = [];
    let waiterRejects: ((err: Error) => void)[] = [];
    let pendingHead = 0;
    let pendingBytes = 0;
    let resolveFinish: (() => void) | undefined;
    const finishPromise = new Promise<void>((r) => {
      resolveFinish = r;
    });
    let onCancelFn: (() => void) | undefined;
    let onStarted: (() => void) | undefined;
    let pendingError: unknown;
    let hasPendingError = false;

    const rejectWaiters = (reason: unknown): void => {
      if (waiterRejects.length === 0) return;
      const err =
        reason instanceof Error
          ? reason
          : new Error(typeof reason === 'string' ? reason : 'Stream write failed.');
      const rejects = waiterRejects;
      waiterResolves = [];
      waiterRejects = [];
      for (const reject of rejects) reject(err);
    };

    const discardPending = (): void => {
      pendingChunks.length = 0;
      pendingHead = 0;
      pendingBytes = 0;
    };

    const failStream = (reason: unknown): void => {
      if (closed) return;
      closed = true;
      pendingError = reason;
      hasPendingError = true;
      discardPending();
      rejectWaiters(reason);
      try {
        ctrl?.close(reason);
      } catch {
        void 0;
      }
      resolveFinish?.();
      onCancelFn?.();
    };

    const isClosed = (): boolean => closed;

    const ensureStarted = (): void => {
      if (!started) {
        started = true;
        onStarted?.();
        const rs = new ReadableStream({
          type: 'direct',
          async pull(directCtrl: BunDirectController) {
            while (pendingHead < pendingChunks.length) {
              const chunk = pendingChunks[pendingHead++]!;
              pendingBytes -= chunk.byteLength;
              try {
                await directCtrl.write(chunk);
              } catch (err) {
                failStream(err);
                try {
                  directCtrl.close(err);
                } catch {
                  void 0;
                }
                return;
              }
            }
            if (pendingHead > 0) {
              pendingChunks.length = 0;
              pendingHead = 0;
              pendingBytes = 0;
            }
            if (closed) {
              try {
                directCtrl.close(hasPendingError ? pendingError : undefined);
              } catch {
                void 0;
              }
              resolveFinish?.();
              return;
            }
            // Expose directCtrl only after pendingChunks drains so concurrent writes stay strictly FIFO.
            ctrl = directCtrl;
            if (waiterResolves.length > 0) {
              const resolves = waiterResolves;
              waiterResolves = [];
              waiterRejects = [];
              for (const resolve of resolves) resolve();
            }
            return finishPromise;
          },
          cancel() {
            closed = true;
            discardPending();
            rejectWaiters(createStreamAbortedError());
            resolveFinish?.();
            onCancelFn?.();
          },
        } as unknown as UnderlyingSource<Uint8Array>);
        sendPromise = this.sendStream(rs);
      }
    };

    const write = (bytes: Uint8Array): Promise<void> => {
      if (closed) {
        return Promise.reject(createStreamAbortedError());
      }
      if (ctrl === undefined) {
        if (pendingBytes + bytes.byteLength > MAX_PENDING_BYTES) {
          const err = new Error('Stream pending buffer limit exceeded.');
          err.name = 'StreamBufferOverflowError';
          failStream(err);
          return Promise.reject(err);
        }
        ensureStarted();
        if (isClosed()) {
          return Promise.reject(createStreamAbortedError());
        }
        pendingChunks.push(bytes);
        pendingBytes += bytes.byteLength;
        if (pendingBytes <= PENDING_HIGH_WATER_BYTES) return BUN_RESOLVED_VOID;
        return new Promise<void>((resolve, reject) => {
          waiterResolves.push(resolve);
          waiterRejects.push(reject);
        });
      }
      let res: number | Promise<number | undefined> | undefined;
      try {
        res = ctrl.write(bytes);
      } catch (err) {
        failStream(err);
        return Promise.reject(
          err instanceof Error ? err : new Error('Stream controller write failed.', { cause: err })
        );
      }
      return res instanceof Promise
        ? res.then(
            () => undefined,
            (err: unknown) => {
              failStream(err);
              throw err;
            }
          )
        : BUN_RESOLVED_VOID;
    };

    return {
      writeBytes: write,
      writeText: (text: string): Promise<void> => write(BUN_TEXT_ENCODER.encode(text)),
      close: (): void => {
        if (closed) return;
        closed = true;
        if (waiterRejects.length > 0) {
          const err = new Error('Cannot write to stream: stream is closed.');
          err.name = 'StreamClosedError';
          discardPending();
          rejectWaiters(err);
        }
        if (!started) {
          started = true;
          onStarted?.();
          sendPromise = this.sendStream(
            new ReadableStream({
              start(c) {
                c.close();
              },
            })
          );
          resolveFinish?.();
          return;
        }
        try {
          ctrl?.close();
        } catch {
          void 0;
        }
        resolveFinish?.();
      },
      error: (err: unknown): void => {
        if (closed) return;
        closed = true;
        if (!started) {
          resolveFinish?.();
          return;
        }
        if (ctrl === undefined) {
          pendingError = err;
          hasPendingError = true;
          discardPending();
          rejectWaiters(err);
        } else {
          try {
            ctrl.close(err);
          } catch {
            void 0;
          }
        }
        resolveFinish?.();
      },
      drive: (run: () => Promise<void>, onCancel: () => void): Promise<void> => {
        onCancelFn = onCancel;
        let resolveDrive: (() => void) | undefined;
        let rejectDrive: ((err: unknown) => void) | undefined;
        const drivePromise = new Promise<void>((resolve, reject) => {
          resolveDrive = resolve;
          rejectDrive = reject;
        });
        onStarted = (): void => {
          resolveDrive?.();
        };
        void (async (): Promise<void> => {
          try {
            await run();
          } catch (err) {
            if (!started) {
              rejectDrive?.(err);
              return;
            }
          } finally {
            resolveFinish?.();
          }
          if (sendPromise !== undefined) {
            try {
              await sendPromise;
            } catch {
              rejectDrive?.(new Error('Stream send failed.'));
              return;
            }
          }
          resolveDrive?.();
        })();
        return drivePromise;
      },
    };
  }
}

export function createBunContext(
  request: Request,
  clientIp?: string | (() => string),
  proxy: ProxyTrust = false,
  server?: ReturnType<typeof Bun.serve>,
  ipState?: BunIpState,
  maxBodySize?: number,
  knownMethod?: HttpMethod,
  knownPath?: string
): BunContext {
  return new BunContext(request, clientIp, proxy, server, ipState, maxBodySize, knownMethod, knownPath);
}
