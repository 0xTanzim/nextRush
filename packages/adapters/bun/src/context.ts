import { getClientIp, getRuntime, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import type { ProxyTrust } from '@nextrush/types';

let cachedBunStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const BUN_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedBunStreams ??= import('@nextrush/stream').then(
    (m) => (cachedBunStreams = m as unknown as WebStreamRunners)
  ));

const STREAM_SINK_KEY = Symbol.for('nr.streamSink');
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
    ipState?: BunIpState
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
    super(request, ip, IS_BUN ? 'bun' : getRuntime(), BUN_STREAMS);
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

  protected override _setFastBatch(
    cold: unknown[],
    names: readonly string[],
    values: readonly string[],
    mask: number,
    tpl: unknown
  ): void {
    if (tpl instanceof Headers) {
      const prev = cold[13] as Headers | undefined;
      if (prev === undefined) {
        cold[13] = new Headers(tpl);
        return;
      }
      const cloned = new Headers(tpl);
      prev.forEach((v, k) => {
        if (!cloned.has(k)) cloned.set(k, v);
      });
      cold[13] = cloned;
      return;
    }
    super._setFastBatch(cold, names, values, mask, tpl);
  }

  /** @internal */
  [STREAM_SINK_KEY](): unknown {
    if (!IS_BUN || this.sendStream !== BunContext.prototype.sendStream) return undefined;
    if (this.responded) return undefined;
    let ctrl: BunDirectController | undefined;
    let closed = false;
    let started = false;
    let sendPromise: Promise<void> | undefined;
    const MAX_PENDING_BYTES = 4 * 1024 * 1024;
    const pendingChunks: Uint8Array[] = [];
    let pendingHead = 0;
    let pendingBytes = 0;
    let resolveFinish: (() => void) | undefined;
    const finishPromise = new Promise<void>((r) => {
      resolveFinish = r;
    });
    let onCancelFn: (() => void) | undefined;

    const ensureStarted = (): void => {
      if (!started) {
        started = true;
        const rs = new ReadableStream({
          type: 'direct',
          pull(directCtrl: BunDirectController) {
            ctrl = directCtrl;
            while (pendingHead < pendingChunks.length) {
              const chunk = pendingChunks[pendingHead++]!;
              pendingBytes -= chunk.byteLength;
              void directCtrl.write(chunk);
            }
            if (pendingHead > 0) {
              pendingChunks.length = 0;
              pendingHead = 0;
              pendingBytes = 0;
            }
            if (closed) {
              try {
                directCtrl.close();
              } catch (err) {
                void err;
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
        pendingChunks.push(bytes);
        pendingBytes += bytes.byteLength;
        return BUN_RESOLVED_VOID;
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
        } catch (err) {
          void err;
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
        try {
          ctrl?.close(err);
        } catch (err) {
          void err;
        }
        resolveFinish?.();
      },
      drive: async (run: () => Promise<void>, onCancel: () => void): Promise<void> => {
        onCancelFn = onCancel;
        try {
          await run();
        } finally {
          resolveFinish?.();
        }
        if (sendPromise !== undefined) {
          await sendPromise;
        }
      },
    };
  }
}

export function createBunContext(
  request: Request,
  clientIp?: string | (() => string),
  proxy: ProxyTrust = false,
  server?: ReturnType<typeof Bun.serve>,
  ipState?: BunIpState
): BunContext {
  return new BunContext(request, clientIp, proxy, server, ipState);
}
