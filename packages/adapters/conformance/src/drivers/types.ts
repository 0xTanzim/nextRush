import type { Application } from '@nextrush/core';
import type { PlatformId, ProxyTrust } from '@nextrush/types';

export interface DispatchInit {
  method?: string;
  path?: string;
  /**
   * An array value sends the field once per entry (duplicate fields); drivers
   * that cannot carry duplicate fields on the wire fold the entries with `', '`.
   */
  headers?: Record<string, string | string[]>;
  body?: string;
  /**
   * Real `fetch` resolves a dot segment client-side on Node, Bun and Deno alike,
   * so a scenario about what the *server* does with a target can only be
   * observed by writing the request line directly.
   */
  verbatimTarget?: boolean;
  proxy?: ProxyTrust;
  /**
   * Node observes its real loopback socket; the Web adapters take this stub so
   * `ctx.ip` (no-proxy path) is deterministic across runtimes.
   */
  directIp?: string;
  /**
   * The handler must boot the application itself, so a pre-boot entry point is
   * never validated by an eager boot. Built through the router-owning factory:
   * routes declared with `app.get(...)` only work once boot mounts the app's own
   * router.
   */
  beforeBoot?: boolean;
  timeout?: number;
  platform?: PlatformId;
}

export interface DispatchResult {
  readonly status: number;
  header(name: string): string | undefined;
  setCookies(): string[];
  text(): string;
}

export type Configure = (app: Application) => void;

/**
 * `real-runtime` — the adapter's own runtime executes the handler, in-process
 * with the test. `simulated` — the adapter is driven from another runtime's
 * test process.
 */
export type RuntimeFidelity = 'real-runtime' | 'simulated';

/**
 * `in-process` invokes the handler directly, so anything that lives in the
 * transport — response framing, connection teardown, the request target exactly
 * as the platform delivered it — is not observable at all and such a scenario is
 * NOT proven by it.
 */
export type Transport = 'socket' | 'in-process';

export interface ConformanceDriver {
  readonly name: string;

  readonly transport: Transport;

  readonly runtimeFidelity: RuntimeFidelity;

  /**
   * Node enforces timeout at the socket level (`server.timeout`) and does not
   * emit a 504.
   */
  readonly handlerTimeout504: boolean;

  /**
   * Edge has no server lifetime, so teardown is intentionally never run.
   */
  readonly teardownOnShutdown: boolean;

  /**
   * Read from the runtime capability matrix, never hard-coded per driver, so a
   * driver and the framework's own claim cannot disagree by accident. A driver
   * that claims the target is preserved and then answers `200` for
   * `/files/../admin` fails.
   */
  readonly rawRequestTarget: boolean;

  /**
   * Only the edge adapter (and serverless, which reuses the edge engine) honor
   * it; Node/Bun/Deno ignore it and fall through to `x-forwarded-for`/`x-real-ip`.
   */
  readonly honorsCloudflareIp: boolean;

  readonly supportsQuery?: boolean;

  /**
   * The built-in adapters record the response and flush it after the chain
   * unwinds, so this is `true` for every built-in driver; an early-flush adapter
   * declares `false` and scenario #29 asserts the header is absent instead of
   * silently passing.
   */
  readonly honorsPostHandlerHeaderWrite?: boolean;

  /**
   * Real Bun.serve rejects an over-limit body via its `maxRequestBodySize`;
   * in-process drivers never see the platform limit.
   */
  readonly platformEnforcedBodyLimit?: boolean;

  readonly platformCountsAsProxyHop?: boolean;

  dispatch(configure: Configure, init?: DispatchInit): Promise<DispatchResult>;

  abortFiresSignal(): Promise<boolean>;

  /**
   * Node/Bun/Deno/Edge deliver a socket close or `Request.signal` abort; serverless
   * delivers a fully-buffered event, so cancellation there is timeout-driven (#13)
   * where `ctx.signal` still fires.
   */
  readonly transportAbortFiresSignal: boolean;

  timeoutResult(): Promise<{ status: number; signalFired: boolean } | null>;

  /**
   * The 504 is reserved for a request that produced nothing; whether a timer was
   * armed is adapter-internal, and Node's synchronous fast path arms none.
   */
  committedResponseOutlivesTimeout(): Promise<{ status: number; body: unknown }>;
}
