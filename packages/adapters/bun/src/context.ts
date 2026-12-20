import { getClientIp, getRuntime, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import type { HttpMethod, ProxyTrust } from '@nextrush/types';
import { STREAM_SINK_KEY } from '@nextrush/types/symbols';

let cachedBunStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const BUN_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedBunStreams ??= import('@nextrush/stream').then(
    (m) => (cachedBunStreams = m as unknown as WebStreamRunners)
  ));


const BUN_TEXT_ENCODER = new TextEncoder();
const BUN_RESOLVED_VOID: Promise<void> = Promise.resolve();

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

    const isClosed = (): boolean => closed;

    const ensureStarted = (): void => {
      if (!started) {
        started = true;
        onStarted?.();
        const rs = new ReadableStream({
          type: 'direct',
          async pull(directCtrl: BunDirectController) {
            ctrl = directCtrl;
            while (pendingHead < pendingChunks.length) {
              const chunk = pendingChunks[pendingHead++]!;
              pendingBytes -= chunk.byteLength;
              try {
                await directCtrl.write(chunk);
              } catch (err) {
                closed = true;
                pendingChunks.length = 0;
                pendingHead = 0;
                pendingBytes = 0;
                pendingError = err;
                hasPendingError = true;
                const rejects = waiterRejects;
                waiterResolves = [];
                waiterRejects = [];
                const reason =
                  err instanceof Error
                    ? err
                    : new Error(typeof err === 'string' ? err : 'Direct stream write failed');
                for (let i = 0; i < rejects.length; i++) rejects[i]!(reason);
                try {
                  directCtrl.close(err);
                } catch {
                  void 0;
                }
                resolveFinish?.();
                return;
              }
            }
            if (pendingHead > 0) {
              pendingChunks.length = 0;
              pendingHead = 0;
              pendingBytes = 0;
            }
            if (waiterResolves.length > 0) {
              const resolves = waiterResolves;
              waiterResolves = [];
              waiterRejects = [];
              for (let i = 0; i < resolves.length; i++) resolves[i]!();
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
            return finishPromise;
          },
          cancel() {
            closed = true;
            pendingChunks.length = 0;
            pendingHead = 0;
            pendingBytes = 0;
            if (waiterRejects.length > 0) {
              const err = new Error('Cannot write to stream: client has disconnected.');
              err.name = 'StreamAbortedError';
              const rejects = waiterRejects;
              waiterResolves = [];
              waiterRejects = [];
              for (let i = 0; i < rejects.length; i++) rejects[i]!(err);
            }
            resolveFinish?.();
            onCancelFn?.();
          },
        } as unknown as UnderlyingSource<Uint8Array>);
        sendPromise = this.sendStream(rs);
      }
    };

    const write = (bytes: Uint8Array): Promise<void> => {
      if (closed) {
        const err = new Error('Cannot write to stream: client has disconnected.');
        err.name = 'StreamAbortedError';
        return Promise.reject(err);
      }
      if (ctrl === undefined) {
        if (pendingBytes + bytes.byteLength > MAX_PENDING_BYTES) {
          const err = new Error('Stream pending buffer limit exceeded.');
          err.name = 'StreamBufferOverflowError';
          return Promise.reject(err);
        }
        ensureStarted();
        if (isClosed()) {
          const err = new Error('Cannot write to stream: client has disconnected.');
          err.name = 'StreamAbortedError';
          return Promise.reject(err);
        }
        pendingChunks.push(bytes);
        pendingBytes += bytes.byteLength;
        if (pendingBytes <= PENDING_HIGH_WATER_BYTES) return BUN_RESOLVED_VOID;
        return new Promise<void>((resolve, reject) => {
          waiterResolves.push(resolve);
          waiterRejects.push(reject);
        });
      }
      const res = ctrl.write(bytes);
      return res instanceof Promise ? res.then(() => undefined) : BUN_RESOLVED_VOID;
    };

    return {
      writeBytes: write,
      writeText: (text: string): Promise<void> => write(BUN_TEXT_ENCODER.encode(text)),
      close: (): void => {
        if (closed) return;
        closed = true;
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
