import { NextRushError, toError } from '@nextrush/errors';
import type { IncomingMessage, Server } from 'node:http';
import type { Socket } from 'node:net';
import { Connection, type ConnectionTraceContext, type WsInstance } from './connection';
import { getObserveHandle } from './observe-handle';
import { RoomManager } from './room-manager';
import {
    DEFAULT_WS_OPTIONS,
    escapeRegex,
    type EdgeWebSocketLike,
    type WebSocketOptions,
    type WSConnection,
    type WSHandler,
    type WSMiddleware,
} from './types';

interface WsServerInstance {
  handleUpgrade(
    request: IncomingMessage,
    socket: Socket,
    head: Buffer,
    callback: (ws: WsInstance) => void,
  ): void;
  close(): void;
}

interface WsModule {
  WebSocketServer: new (options: {
    noServer: boolean;
    maxPayload?: number;
    perMessageDeflate?: boolean;
  }) => WsServerInstance;
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE_ID = '00000000000000000000000000000000';
const ZERO_SPAN_ID = '0000000000000000';

function parseTraceparentHeader(header: string | undefined): ConnectionTraceContext | undefined {
  if (typeof header !== 'string') return undefined;
  const trimmed = header.trim().toLowerCase();
  const match = TRACEPARENT_RE.exec(trimmed);
  if (!match) return undefined;
  const traceId = match[1]!;
  const spanId = match[2]!;
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return undefined;
  return { traceId, spanId, traceparent: trimmed };
}

function readHeader(
  headers: Headers | Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') {
    const val = (headers as Headers).get(name);
    return val ?? undefined;
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  const val = rec[name] ?? rec[name.toLowerCase()];
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

function normalizeIncomingRequest(
  request: Request | IncomingMessage | { url?: string; headers?: Headers | Record<string, string | string[] | undefined> },
): IncomingMessage {
  if (typeof Request !== 'undefined' && request instanceof Request) {
    const headersObj: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headersObj[k.toLowerCase()] = v;
    });
    return {
      url: request.url,
      headers: headersObj,
      method: request.method,
    } as unknown as IncomingMessage;
  }
  const req = request as { url?: string; headers?: Headers | Record<string, string | string[] | undefined> };
  if (req.headers && typeof (req.headers as Headers).forEach === 'function') {
    const headersObj: Record<string, string> = {};
    (req.headers as Headers).forEach((v, k) => {
      headersObj[k.toLowerCase()] = v;
    });
    return { ...req, headers: headersObj } as unknown as IncomingMessage;
  }
  return request as IncomingMessage;
}

function parseUpgradePath(rawUrl: string | undefined, host: string | undefined): string | null {
  const target = rawUrl ?? '/';
  for (let i = 0; i < target.length; i++) {
    const code = target.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x5c) return null;
  }
  if (target.charCodeAt(0) === 0x2f) {
    if (target.charCodeAt(1) === 0x2f) return null;
    const queryStart = target.indexOf('?');
    const hashStart = target.indexOf('#');
    const cut = queryStart < 0 ? hashStart : hashStart < 0 ? queryStart : Math.min(queryStart, hashStart);
    const path = cut < 0 ? target : target.slice(0, cut);
    let needsUrlNorm = false;
    for (let i = 0; i < path.length; i++) {
      const code = path.charCodeAt(i);
      if (
        code === 0x20 ||
        code === 0x25 ||
        code >= 0x80 ||
        (code === 0x2e && i > 0 && path.charCodeAt(i - 1) === 0x2f)
      ) {
        needsUrlNorm = true;
        break;
      }
    }
    if (!needsUrlNorm) return path;
    try {
      return new URL(target, 'http://localhost').pathname;
    } catch {
      return null;
    }
  }
  try {
    if (target.startsWith('http://') || target.startsWith('https://')) {
      return new URL(target).pathname;
    }
    const safeHost = typeof host === 'string' && host.length > 0 ? host : 'localhost';
    return new URL(target, `http://${safeHost}`).pathname;
  } catch {
    return null;
  }
}

async function loadWsLibrary(): Promise<WsModule> {
  try {
    return await import('ws');
  } catch (err) {
    throw new NextRushError(
      '[@nextrush/websocket] The "ws" package is required.\n\n' +
        '  npm install ws\n' +
        '  # or with types\n' +
        '  npm install ws @types/ws\n',
      {
        status: 500,
        code: 'WS_MISSING_DEPENDENCY',
        fix: 'Install ws: pnpm add ws',
        cause: err,
      },
    );
  }
}

export class WebSocketServer {
  private wss: WsServerInstance | null = null;
  private readonly connections = new Map<
    WSConnection,
    { lastPongAt: number; pingSentAt: number | null }
  >();
  private readonly routes = new Map<string, WSHandler>();
  private readonly middlewares: WSMiddleware[] = [];
  private readonly roomManager: RoomManager;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private initialized = false;

  private readonly resolvedOptions: Required<
    Omit<
      WebSocketOptions,
      'verifyClient' | 'onConnection' | 'onClose' | 'onError' | 'onBackpressureDrop'
    >
  >;
  private readonly allowAllOrigins: boolean;
  private readonly exactOrigins: Set<string>;
  private readonly singleWildcardOrigins: readonly [prefix: string, suffix: string][];
  private readonly wildcardOriginRegexes: RegExp[];
  private pendingConnections = 0;
  private readonly customCallbacks: Pick<
    WebSocketOptions,
    'verifyClient' | 'onConnection' | 'onClose' | 'onError' | 'onBackpressureDrop'
  >;

  constructor(options: WebSocketOptions = {}) {
    this.resolvedOptions = {
      ...DEFAULT_WS_OPTIONS,
      ...options,
      clientTimeout: options.clientTimeout ?? DEFAULT_WS_OPTIONS.clientTimeout,
      maxBufferedAmount: options.maxBufferedAmount ?? DEFAULT_WS_OPTIONS.maxBufferedAmount,
    };
    if (
      typeof this.resolvedOptions.clientTimeout !== 'number' ||
      !Number.isFinite(this.resolvedOptions.clientTimeout) ||
      this.resolvedOptions.clientTimeout <= 0
    ) {
      throw new NextRushError(
        `Invalid WebSocket clientTimeout: expected a positive finite number, received ${String(this.resolvedOptions.clientTimeout)}`,
        {
          status: 400,
          code: 'WS_INVALID_OPTIONS',
          fix: 'Pass a positive finite clientTimeout in milliseconds (e.g. clientTimeout: 60000).',
        },
      );
    }
    let allowAll = false;
    const exact = new Set<string>();
    const singleWildcards: [string, string][] = [];
    const regexes: RegExp[] = [];
    for (const allowed of this.resolvedOptions.allowedOrigins) {
      if (allowed === '*') {
        allowAll = true;
      } else {
        const starIdx = allowed.indexOf('*');
        if (starIdx !== -1) {
          if (!allowed.includes('*', starIdx + 1)) {
            singleWildcards.push([allowed.slice(0, starIdx), allowed.slice(starIdx + 1)]);
          } else {
            const escaped = escapeRegex(allowed).replace(/\\\*/g, '[^/?#@:\\s]+');
            regexes.push(new RegExp('^' + escaped + '$'));
          }
        } else {
          exact.add(allowed);
        }
      }
    }
    this.allowAllOrigins = allowAll;
    this.exactOrigins = exact;
    this.singleWildcardOrigins = singleWildcards;
    this.wildcardOriginRegexes = regexes;
    this.customCallbacks = {
      verifyClient: options.verifyClient,
      onConnection: options.onConnection,
      onClose: options.onClose,
      onError: options.onError,
      onBackpressureDrop: options.onBackpressureDrop,
    };
    this.roomManager = new RoomManager(
      this.resolvedOptions.maxRoomsPerConnection,
      (err, conn) => {
        this.reportError(conn, err);
      },
    );
  }

  private reportError(connection: WSConnection | undefined, err: unknown): void {
    const onError = this.customCallbacks.onError;
    if (!onError) return;
    (onError as (connection: WSConnection | undefined, error: Error) => void)(
      connection,
      toError(err),
    );
  }

  private reportUpgradeError(path: string | null, code: string, err: unknown): void {
    const cause = toError(err);
    const reported =
      cause instanceof NextRushError && cause.code === code
        ? cause
        : new NextRushError(
            `[@nextrush/websocket] Upgrade failed${
              path === null ? '' : ` for ${path}`
            }: ${cause.message}`,
            {
              status: 500,
              code,
              cause: err,
              fix: 'Inspect what the verifyClient hook or the upgrade socket threw for this path.',
            },
          );
    this.reportError(undefined, reported);
  }

  on(path: string, handler: WSHandler): this {
    this.routes.set(path, handler);
    return this;
  }

  use(middleware: WSMiddleware): this {
    this.middlewares.push(middleware);
    return this;
  }

  upgrade(): (ctx: unknown, next: () => Promise<void>) => Promise<void> {
    return (_ctx: unknown, next: () => Promise<void>) => next();
  }

  /**
   * Attach to a Node HTTP server and handle WebSocket upgrades.
   */
  async attach(httpServer: Server): Promise<void> {
    if (this.initialized) return;

    const ws = await loadWsLibrary();

    this.wss = new ws.WebSocketServer({
      noServer: true,
      maxPayload: this.resolvedOptions.maxPayload,
      perMessageDeflate: this.resolvedOptions.perMessageDeflate,
    });

    httpServer.on('upgrade', (request, socket, head) => {
      this.handleUpgrade(request, socket as Socket, head);
    });

    if (this.resolvedOptions.heartbeatInterval > 0) {
      this.startHeartbeat();
    }

    this.initialized = true;
  }

  handleWebSocket(
    ws: EdgeWebSocketLike,
    request: Request | IncomingMessage | { url?: string; headers?: Headers | Record<string, string | string[] | undefined> },
  ): void {
    const normalized = normalizeIncomingRequest(request);
    const path = parseUpgradePath(normalized.url, readHeader(normalized.headers, 'host'));
    if (path === null) {
      ws.close(1008, 'Bad Request');
      return;
    }
    if (!this.matchPath(path)) {
      ws.close(1008, 'Not Found');
      return;
    }
    if (!this.verifyOrigin(normalized)) {
      ws.close(1008, 'Forbidden');
      return;
    }
    if (
      this.resolvedOptions.maxConnections > 0 &&
      this.connections.size + this.pendingConnections >= this.resolvedOptions.maxConnections
    ) {
      ws.close(1013, 'Service Unavailable');
      return;
    }
    if (this.customCallbacks.verifyClient) {
      let verified: boolean | Promise<boolean>;
      try {
        verified = this.customCallbacks.verifyClient(normalized);
      } catch (err: unknown) {
        this.reportError(undefined, err);
        ws.close(1011, 'Internal Server Error');
        return;
      }
      if (
        typeof verified === 'object' &&
        (verified as unknown) !== null &&
        typeof (verified as PromiseLike<unknown>).then === 'function'
      ) {
        this.pendingConnections++;
        void Promise.resolve(verified).then(
          (ok) => {
            this.pendingConnections--;
            if (!ok) {
              ws.close(1008, 'Unauthorized');
              return;
            }
            if (
              this.resolvedOptions.maxConnections > 0 &&
              this.connections.size >= this.resolvedOptions.maxConnections
            ) {
              ws.close(1013, 'Service Unavailable');
              return;
            }
            ws.accept?.();
            this.onConnection(ws, normalized, path);
          },
          (err: unknown) => {
            this.pendingConnections--;
            this.reportError(undefined, err);
            ws.close(1011, 'Internal Server Error');
          },
        );
        return;
      }
      if (!verified) {
        ws.close(1008, 'Unauthorized');
        return;
      }
    }
    ws.accept?.();
    this.onConnection(ws, normalized, path);
  }

  handleUpgradeWeb(request: Request): Response {
    const path = parseUpgradePath(request.url, undefined);
    if (path === null) {
      return new Response('Bad Request', { status: 400 });
    }
    if (!this.matchPath(path)) {
      return new Response('Not Found', { status: 404 });
    }
    const normalized = normalizeIncomingRequest(request);
    if (!this.verifyOrigin(normalized)) {
      return new Response('Forbidden', { status: 403 });
    }
    if (
      this.resolvedOptions.maxConnections > 0 &&
      this.connections.size + this.pendingConnections >= this.resolvedOptions.maxConnections
    ) {
      return new Response('Service Unavailable', { status: 503 });
    }

    if (this.customCallbacks.verifyClient) {
      try {
        const verified = this.customCallbacks.verifyClient(normalized);
        if (
          typeof verified === 'object' &&
          (verified as unknown) !== null &&
          typeof (verified as PromiseLike<unknown>).then === 'function'
        ) {
          this.reportError(
            undefined,
            new NextRushError('Async verifyClient is not supported in synchronous handleUpgradeWeb().', {
              status: 500,
              code: 'WS_ASYNC_VERIFY_UNSUPPORTED',
            }),
          );
          return new Response('Internal Server Error', { status: 500 });
        }
        if (!verified) {
          return new Response('Unauthorized', { status: 401 });
        }
      } catch (err: unknown) {
        this.reportError(undefined, err);
        return new Response('Internal Server Error', { status: 500 });
      }
    }

    const WebSocketPairCtor = (globalThis as unknown as {
      WebSocketPair?: new () => { 0: EdgeWebSocketLike; 1: EdgeWebSocketLike };
    }).WebSocketPair;
    if (typeof WebSocketPairCtor !== 'function') {
      throw new NextRushError('WebSocketPair is not available in this runtime.', {
        status: 500,
        code: 'WS_UNSUPPORTED_RUNTIME',
        fix: 'Use wss.attach(httpServer) on Node.js or run inside an Edge runtime that provides WebSocketPair.',
      });
    }

    const pair = new WebSocketPairCtor();
    const client = pair[0];
    const server = pair[1];
    server.accept?.();
    this.onConnection(server, normalized, path);
    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: unknown });
  }

  private handleUpgrade(
    request: IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): void {
    const path = parseUpgradePath(request.url, readHeader(request.headers, 'host'));
    if (path === null) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!this.matchPath(path)) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!this.verifyOrigin(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    if (
      this.resolvedOptions.maxConnections > 0 &&
      this.connections.size + this.pendingConnections >= this.resolvedOptions.maxConnections
    ) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }

    this.pendingConnections += 1;
    let slotReleased = false;
    let socketClosed = false;
    let verifying = true;
    const releaseSlot = (): void => {
      if (slotReleased) return;
      slotReleased = true;
      socket.removeListener('close', handleSocketClose);
      socket.removeListener('error', handleSocketError);
      this.pendingConnections = Math.max(0, this.pendingConnections - 1);
    };

    const handleSocketClose = (): void => {
      if (slotReleased) return;
      if (verifying) {
        socketClosed = true;
        return;
      }
      releaseSlot();
    };

    const handleSocketError = (err: unknown): void => {
      if (slotReleased) return;
      releaseSlot();
      this.reportUpgradeError(path, 'WS_HANDSHAKE_SOCKET_ERROR', err);
      socket.destroy();
    };

    socket.on('close', handleSocketClose);
    socket.on('error', handleSocketError);

    this.verifyClient(request)
      .then((allowed) => {
        verifying = false;
        if (slotReleased) return;

        if (!allowed) {
          releaseSlot();
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        if (socketClosed) {
          releaseSlot();
          return;
        }

        if (
          this.resolvedOptions.maxConnections > 0 &&
          this.connections.size >= this.resolvedOptions.maxConnections
        ) {
          releaseSlot();
          socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
          socket.destroy();
          return;
        }

        try {
          this.wss!.handleUpgrade(request, socket, head, (ws) => {
            releaseSlot();
            this.onConnection(ws, request, path);
          });
        } catch (err: unknown) {
          releaseSlot();
          this.reportUpgradeError(path, 'WS_UPGRADE_FAILED', err);
          socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
          socket.destroy();
        }
      })
      .catch((err: unknown) => {
        verifying = false;
        if (slotReleased) return;
        releaseSlot();
        this.reportUpgradeError(path, 'WS_UPGRADE_FAILED', err);
        socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
        socket.destroy();
      });
  }

  private async verifyClient(request: IncomingMessage): Promise<boolean> {
    if (this.customCallbacks.verifyClient) {
      return this.customCallbacks.verifyClient(request);
    }
    return true;
  }

  private verifyOrigin(request: IncomingMessage): boolean {
    if (this.resolvedOptions.allowedOrigins.length === 0 || this.allowAllOrigins) {
      return true;
    }

    const origin = request.headers.origin;
    if (!origin) return false;
    if (this.exactOrigins.has(origin)) return true;

    if (this.singleWildcardOrigins.length === 0 && this.wildcardOriginRegexes.length === 0) {
      return false;
    }
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(origin).origin;
    } catch {
      return false;
    }
    if (parsedOrigin !== origin) return false;

    for (const [prefix, suffix] of this.singleWildcardOrigins) {
      if (
        origin.length > prefix.length + suffix.length &&
        origin.startsWith(prefix) &&
        origin.endsWith(suffix)
      ) {
        let valid = true;
        const end = origin.length - suffix.length;
        for (let j = prefix.length; j < end; j++) {
          const ch = origin.charCodeAt(j);
          if (ch <= 0x20 || ch === 0x2f || ch === 0x3f || ch === 0x23 || ch === 0x40 || ch === 0x3a) {
            valid = false;
            break;
          }
        }
        if (valid) return true;
      }
    }
    for (const regex of this.wildcardOriginRegexes) {
      if (regex.test(origin)) return true;
    }
    return false;
  }

  private matchPath(requestPath: string): boolean {
    for (const routePath of this.routes.keys()) {
      if (this.pathMatches(routePath, requestPath)) {
        return true;
      }
    }

    const paths = Array.isArray(this.resolvedOptions.path)
      ? this.resolvedOptions.path
      : [this.resolvedOptions.path];

    return paths.some((p) => this.pathMatches(p, requestPath));
  }

  private pathMatches(pattern: string, path: string): boolean {
    if (pattern === path) return true;
    if (pattern === '*' || pattern === '/*') return true;

    if (pattern.includes(':')) {
      const patternParts = pattern.split('/');
      const pathParts = path.split('/');

      if (patternParts.length !== pathParts.length) return false;

      return patternParts.every((part, i) => {
        if (part.startsWith(':')) return true;
        return part === pathParts[i];
      });
    }

    if (pattern.endsWith('*')) {
      const prefix = pattern.slice(0, -1);
      return path.startsWith(prefix);
    }

    return false;
  }

  private onConnection(
    ws: WsInstance,
    request: IncomingMessage,
    path: string,
  ): void {
    const traceCtx = parseTraceparentHeader(readHeader(request.headers, 'traceparent'));
    const connection = new Connection(
      ws,
      request,
      this.roomManager,
      (conn, err) => {
        this.reportError(conn, err);
      },
      traceCtx,
      this.resolvedOptions.maxBufferedAmount,
      this.customCallbacks.onBackpressureDrop,
    );

    const establish = (): void => {
      const nowMs = (): number =>
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      this.connections.set(connection, { lastPongAt: nowMs(), pingSentAt: null });

      connection.on('pong', () => {
        const state = this.connections.get(connection);
        if (!state) return;
        const now = nowMs();
        if (
          state.pingSentAt !== null &&
          now - state.pingSentAt >= this.resolvedOptions.clientTimeout
        ) {
          connection.close(1001, 'Connection timeout');
          this.connections.delete(connection);
          return;
        }
        state.lastPongAt = now;
        state.pingSentAt = null;
      });

      connection.on('close', (code: number, reason: string) => {
        this.connections.delete(connection);
        this.customCallbacks.onClose?.(connection, code, reason);
      });

      connection.on('error', (error) => {
        this.reportError(connection, error);
      });

      this.customCallbacks.onConnection?.(connection);

      this.executeMiddlewares(connection, request, () => {
        const handler = this.findHandler(path);
        if (handler) {
          try {
            Promise.resolve(handler(connection, request)).catch((error: unknown) => {
              this.reportError(connection, error);
            });
          } catch (error) {
            this.reportError(connection, error);
          }
        }
      });
    };

    const handle = getObserveHandle();
    if (handle?.trace !== undefined) {
      const attrs: Record<string, string | number | boolean> = {
        'network.protocol.name': 'websocket',
        'url.path': path,
        'ws.connection.id': connection.id,
      };
      if (traceCtx?.traceId) {
        attrs['trace.parent_id'] = traceCtx.traceId;
      }
      handle.trace('ws.connect', establish, {
        kind: 'SERVER',
        attributes: attrs,
      });
      return;
    }

    establish();
  }

  private findHandler(path: string): WSHandler | undefined {
    if (this.routes.has(path)) {
      return this.routes.get(path);
    }

    for (const [pattern, handler] of this.routes) {
      if (this.pathMatches(pattern, path)) {
        return handler;
      }
    }

    return undefined;
  }

  private executeMiddlewares(
    connection: WSConnection,
    request: IncomingMessage,
    done: () => void,
  ): void {
    let index = 0;

    const next = (): void => {
      if (index >= this.middlewares.length) {
        done();
        return;
      }

      const middleware = this.middlewares[index];
      index++;

      if (!middleware) {
        done();
        return;
      }

      try {
        const result = middleware(connection, request, next) as Promise<void> | undefined;
        if (result && typeof result.then === 'function') {
          result.catch((error: unknown) => {
            this.reportError(connection, error);
          });
        }
      } catch (error) {
        this.reportError(connection, error);
      }
    };

    next();
  }

  private startHeartbeat(): void {
    const heartbeatInterval = this.resolvedOptions.heartbeatInterval;
    const clientTimeout = this.resolvedOptions.clientTimeout;
    const tickInterval = Math.max(1, Math.min(heartbeatInterval, clientTimeout));

    this.heartbeatTimer = setInterval(() => {
      const now =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      for (const [conn, state] of this.connections) {
        const connection = conn as Connection;

        if (!connection.isOpen) {
          this.connections.delete(conn);
          continue;
        }

        if (state.pingSentAt !== null) {
          if (now - state.pingSentAt >= clientTimeout) {
            connection.close(1001, 'Connection timeout');
            this.connections.delete(conn);
          }
          continue;
        }

        if (now - state.lastPongAt >= tickInterval) {
          state.pingSentAt = now;
          try {
            connection.ping();
          } catch (err: unknown) {
            this.reportError(connection, err);
          }
        }
      }
    }, tickInterval);

    (this.heartbeatTimer as unknown as { unref?: () => void }).unref?.();
  }

  getConnections(): WSConnection[] {
    return Array.from(this.connections.keys());
  }

  getConnectionCount(): number {
    return this.connections.size;
  }

  broadcast(data: string | Buffer, exclude?: WSConnection): void {
    for (const conn of this.connections.keys()) {
      if (exclude && conn === exclude) continue;
      try {
        conn.send(data);
      } catch (err) {
        this.reportError(conn, err);
      }
    }
  }

  broadcastJson(data: unknown, exclude?: WSConnection): void {
    try {
      this.broadcast(JSON.stringify(data), exclude);
    } catch (err) {
      this.reportError(undefined, err);
    }
  }

  broadcastToRoom(
    room: string,
    data: string | Buffer,
    exclude?: WSConnection,
  ): void {
    this.roomManager.broadcast(room, data, exclude);
  }

  broadcastJsonToRoom(
    room: string,
    data: unknown,
    exclude?: WSConnection,
  ): void {
    this.roomManager.broadcastJson(room, data, exclude);
  }

  getRooms(): string[] {
    return this.roomManager.getAllRooms();
  }

  getRoomConnections(room: string): WSConnection[] {
    return this.roomManager.getConnections(room);
  }

  closeAll(code = 1000, reason = 'Server shutdown'): void {
    for (const conn of this.connections.keys()) {
      conn.close(code, reason);
    }
    this.connections.clear();
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.closeAll();
    this.roomManager.clear();
    this.wss?.close();
    this.initialized = false;
  }
}
