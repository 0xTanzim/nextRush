/**
 * @nextrush/adapter-bun - Context Implementation
 *
 * Bun-specific Context implementation using Web Request/Response APIs.
 *
 * @remarks
 * Extends the shared {@link WebContextBase} (F-08, ADR-0010), which owns the
 * response-building logic (json/send/html/redirect/set/getResponse and body
 * suppression, composed from {@link WebResponseBuilder}), the lazy `raw`/
 * `signal`/`triggerTimeout`, the streaming methods, and
 * `get`/`next`/`throw`/`assert` — defined once across the Web adapters rather
 * than copy-pasted per runtime. This file supplies only what is genuinely
 * Bun-specific: resolving `ip` from `server.requestIP()`.
 *
 * @packageDocumentation
 */

import { getClientIp, getRuntime, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import type { ProxyTrust } from '@nextrush/types';

/**
 * Bun Context implementation
 *
 * @remarks
 * Uses Bun's native Web Request/Response APIs for optimal performance.
 * The response is built internally (via the inherited {@link WebResponseBuilder}
 * composition) and returned via `getResponse()`.
 *
 * @example
 * ```typescript
 * const ctx = new BunContext(request);
 * ctx.json({ message: 'Hello from Bun!' });
 * const response = ctx.getResponse();
 * ```
 */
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
    let pullPromise: Promise<BunDirectController | undefined> | undefined;
    let resolvePull: ((c: BunDirectController | undefined) => void) | undefined;
    let resolveFinish: (() => void) | undefined;
    const finishPromise = new Promise<void>((r) => {
      resolveFinish = r;
    });
    let onCancelFn: (() => void) | undefined;

    const ensureStarted = (): Promise<BunDirectController | undefined> | undefined => {
      if (!started) {
        started = true;
        pullPromise = new Promise<BunDirectController | undefined>((r) => {
          resolvePull = r;
        });
        const rs = new ReadableStream({
          type: 'direct',
          pull(directCtrl: BunDirectController) {
            ctrl = directCtrl;
            resolvePull?.(directCtrl);
            return finishPromise;
          },
          cancel() {
            closed = true;
            resolvePull?.(undefined);
            resolveFinish?.();
            onCancelFn?.();
          },
        } as unknown as UnderlyingSource<Uint8Array>);
        sendPromise = this.sendStream(rs);
      }
      return ctrl !== undefined ? undefined : pullPromise;
    };

    const write = (bytes: Uint8Array): Promise<void> => {
      if (closed) {
        const err = new Error('Cannot write to stream: client has disconnected.');
        err.name = 'StreamAbortedError';
        return Promise.reject(err);
      }
      if (ctrl === undefined) {
        const waitPull = ensureStarted();
        if (waitPull !== undefined) {
          return waitPull.then((directCtrl) => {
            if (closed || directCtrl === undefined) {
              const err = new Error('Cannot write to stream: client has disconnected.');
              err.name = 'StreamAbortedError';
              return Promise.reject(err);
            }
            const res = directCtrl.write(bytes);
            return res instanceof Promise ? res.then(() => undefined) : BUN_RESOLVED_VOID;
          });
        }
      }
      const res = ctrl!.write(bytes);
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
        } catch {
          // Already closed by consumer.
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
        } catch {
          // Already closed by consumer.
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

/**
 * Create a new BunContext
 *
 * @param request - Web API Request object
 * @param clientIp - The client address, or a resolver called on the first `ctx.ip` read
 * @param proxy - Proxy-trust policy for client-address resolution
 * @param server - Platform server reference; when supplied (and `clientIp` is not),
 *   `ctx.ip` resolves from `server.requestIP` on the first read with no per-request closure
 * @returns BunContext instance
 */
export function createBunContext(
  request: Request,
  clientIp?: string | (() => string),
  proxy: ProxyTrust = false,
  server?: ReturnType<typeof Bun.serve>,
  ipState?: BunIpState
): BunContext {
  return new BunContext(request, clientIp, proxy, server, ipState);
}
