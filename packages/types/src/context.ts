import type { HttpMethod, IncomingHeaders, RawHttp, ResponseBody, ResponseOptions } from './http';
import { OUTGOING_RESPONSE, type OutgoingResponseHandle } from './outgoing-response';
import type { CookieCapability } from './cookies';
import type { BodySource, PlatformId, Runtime } from './runtime';
import type {
  NDJSONStreamWriter,
  SSEStreamOptions,
  SSEStreamWriter,
  StreamOptions,
  StreamRun,
  TextStreamWriter,
} from './stream';

export type RouteParams = Record<string, string>;

export type QueryParams = Record<string, string | string[] | undefined>;

export type ContextState = Record<string | symbol, unknown>;

export interface Context {
  readonly method: HttpMethod;

  readonly url: string;

  /** Canonicalized by the router; prefer over `originalPath` for policy/routing comparisons. */
  readonly path: string;

  /** Raw request target before router canonicalization; populated once router dispatch runs. */
  readonly originalPath?: string;

  readonly query: QueryParams;

  readonly headers: IncomingHeaders;

  readonly ip: string;

  /** Throws `BodyParserError` (`BODY_NOT_READ`) if accessed before `readBody()` in lazy mode. */
  body: unknown;

  /**
   * Read the request body, parsing it once and caching the result.
   *
   * @remarks
   * The portable way to consume a request body: the same call works with eager
   * parsing (resolves from the body the middleware already parsed) and with
   * `bodyParser({ lazy: true })` (performs the deferred read and parse).
   *
   * Concurrent calls share a single read, so the single-consumption body source
   * is never drained twice. A failed read caches its error for the rest of the
   * request, so a retry cannot re-read a consumed stream or produce a different
   * outcome.
   *
   * Resolves with `undefined` when no parser claimed the request (a bodyless
   * method, an unmatched media type under the `'ignore'` policy) or when the
   * parser found an empty JSON body.
   *
   * @typeParam T - Expected parsed body type. Not validated; the caller asserts.
   *
   * @example
   * ```typescript
   * app.post('/hooks', async (ctx) => {
   *   const payload = await ctx.readBody<{ id: string }>();
   *   return ctx.json({ received: payload.id });
   * });
   * ```
   *
   * @see RFC-047
   */
  readBody<T = unknown>(): Promise<T>;

  /**
   * Route parameters from URL path
   *
   * @example
   * ```typescript
   * // Route: /users/:id/posts/:postId
   * // URL: /users/123/posts/456
   * ctx.params // { id: '123', postId: '456' }
   * ```
   */
  params: RouteParams;

  /**
   * HTTP response status code
   * @default 200
   *
   * @example
   * ```typescript
   * ctx.status = 201; // Created
   * ctx.status = 404; // Not Found
   * ```
   */
  status: number;

  /**
   * Send JSON response
   * Automatically sets Content-Type: application/json
   *
   * @param data - Data to serialize as JSON
   * @param statusOrOptions - Explicit status, or response options carrying
   *   `status` and `headers`. An explicit status overrides the carried
   *   `ctx.status` and is recorded back onto it. Omitting it keeps the carried
   *   status (default 200).
   *
   * @example
   * ```typescript
   * ctx.json({ users: [] });
   * ctx.json({ id: 'u_123' }, 201);
   * ctx.json({ id: 'u_123' }, { status: 201, headers: { Location: '/users/u_123' } });
   * ```
   */
  json(data: unknown, statusOrOptions?: number | ResponseOptions): void;

  /**
   * Send response (text, buffer, or stream)
   * Automatically detects content type
   *
   * @param data - Response data
   * @param statusOrOptions - Explicit status, or response options carrying
   *   `status` and `headers` (see {@link json}).
   *
   * @example
   * ```typescript
   * ctx.send('Hello World');
   * ctx.send('Created', 201);
   * ctx.send('Created', { headers: { Location: '/items/1' } });
   * ctx.send(Buffer.from('binary data'));
   * ctx.send(fileStream);
   * ```
   */
  send(data: ResponseBody, statusOrOptions?: number | ResponseOptions): void;

  /**
   * Send HTML response
   * Automatically sets Content-Type: text/html
   *
   * @param content - HTML string
   * @param statusOrOptions - Explicit status, or response options carrying
   *   `status` and `headers` (see {@link json}).
   *
   * @example
   * ```typescript
   * ctx.html('<h1>Hello World</h1>');
   * ctx.html('<h1>Created</h1>', { status: 201 });
   * ```
   */
  html(content: string, statusOrOptions?: number | ResponseOptions): void;

  redirect(url: string, status?: number): void;

  throw(status: number, message?: string): never;

  assert(condition: unknown, status: number, message?: string): asserts condition;

  set(field: string, value: string | number | string[]): void;

  get(field: string): string | undefined;

  next(): Promise<void>;

  setNext?(fn: Next): void;

  readonly responded: boolean;

  /** @internal */
  readonly [OUTGOING_RESPONSE]?: OutgoingResponseHandle;

  state: ContextState;

  /**
   * Cookie capability (RFC-034).
   *
   * Always present on every context; the `cookies()` middleware activates it
   * by replacing the uninitialized slot with a per-request cookie store.
   * Before activation, every operation throws `CapabilityNotInitializedError`
   * (`@nextrush/errors`) — property access itself never throws.
   *
   * @example
   * ```typescript
   * app.use(cookies());
   *
   * app.get('/login', (ctx) => {
   *   ctx.cookies.set('session', 'abc', { httpOnly: true, maxAge: 86400 });
   *   const session = ctx.cookies.get('session');
   * });
   * ```
   */
  cookies: CookieCapability;

  /**
   * Raw HTTP objects (platform-specific)
   * Escape hatch for advanced use cases
   *
   * @remarks
   * The type of `raw` depends on the adapter:
   * - Node.js: `{ req: IncomingMessage, res: ServerResponse }`
   * - Bun/Deno/Edge: `{ req: Request, res: Response | undefined }`
   *
   * @example
   * ```typescript
   * // Node.js adapter
   * ctx.raw.req.socket.remoteAddress;
   *
   * // Web API adapter (Bun/Deno/Edge)
   * ctx.raw.req.headers.get('authorization');
   * ```
   */
  readonly raw: RawHttp;

  /**
   * Current JavaScript runtime
   *
   * @remarks
   * Useful for runtime-specific optimizations or conditional logic.
   *
   * @example
   * ```typescript
   * if (ctx.runtime === 'bun') {
   *   // Bun-specific optimization
   * }
   * ```
   */
  readonly runtime: Runtime;

  /**
   * Named deployment platform, when known — orthogonal to {@link runtime}.
   *
   * @remarks
   * `undefined` on adapters/runtimes with no named platform to report (e.g.
   * plain Node.js, Bun, Deno). On `@nextrush/adapter-edge` and
   * `@nextrush/adapter-serverless`, set when the platform is detectable
   * (Cloudflare Workers, Vercel Edge, Netlify Edge) or explicitly known by
   * the Tier-1 handler that built this context (AWS Lambda, Google Cloud
   * Functions, Azure Functions).
   *
   * @example
   * ```typescript
   * if (ctx.platform === 'lambda') {
   *   // AWS Lambda-specific behavior
   * }
   * ```
   */
  readonly platform: PlatformId | undefined;

  /**
   * Body source for cross-runtime body reading
   *
   * @remarks
   * Used by body parsers to read request bodies in a runtime-agnostic way.
   * Most applications should use `ctx.body` (set by body-parser middleware)
   * instead of accessing `bodySource` directly.
   *
   * @example
   * ```typescript
   * // In a custom body parser
   * const text = await ctx.bodySource.text();
   * const json = JSON.parse(text);
   * ```
   */
  readonly bodySource: BodySource;

  /**
   * Abort signal that fires when the client disconnects mid-response.
   *
   * @internal
   * @remarks
   * Adapter-level primitive consumed by `@nextrush/stream`. Handlers should use
   * `writer.signal` inside `ctx.stream()`/`ctx.sse()`/`ctx.ndjson()` instead of
   * accessing this directly. Synthesized on Node from response `close`/request
   * `aborted`; passed through natively on Bun/Deno/Edge from `Request.signal`.
   */
  readonly signal: AbortSignal;

  /**
   * Send a raw byte stream as the response body.
   *
   * @internal
   * @remarks
   * Adapter-level transport primitive consumed by `@nextrush/stream`. Not
   * intended for direct handler use — use `ctx.stream()`/`ctx.sse()`/
   * `ctx.ndjson()`. Resolves when the stream is fully flushed (Node) or once the
   * response body is wired (Bun/Deno/Edge).
   *
   * @param source - A Web `ReadableStream` of bytes to stream to the client.
   */
  sendStream(source: ReadableStream<Uint8Array>): Promise<void>;

  /**
   * Stream a raw text/byte response. The connection closes automatically when
   * the callback resolves.
   *
   * @param run - Callback that receives a {@link TextStreamWriter}.
   *
   * @example
   * ```typescript
  stream(run: StreamRun<TextStreamWriter>, options?: StreamOptions): Promise<void>;

  sse(run: StreamRun<SSEStreamWriter>, options?: SSEStreamOptions): Promise<void>;

  ndjson(run: StreamRun<NDJSONStreamWriter>, options?: StreamOptions): Promise<void>;
}

export type Next = () => Promise<void>;

export type Middleware = (ctx: Context, next: Next) => void | Promise<void>;

export type RouteHandler = Middleware;

export interface ContextOptions {
  method: HttpMethod;
  url: string;
  headers?: IncomingHeaders;
  ip?: string;
  raw: RawHttp;
}
