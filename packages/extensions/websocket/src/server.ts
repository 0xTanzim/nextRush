import { NextRushError, toError } from '@nextrush/errors';
import type { IncomingMessage, Server } from 'node:http';
import type { Socket } from 'node:net';
import { Connection, type ConnectionTraceContext, type WsInstance } from './connection';
import { getObserveHandle } from './observe-handle';
import { RoomManager } from './room-manager';
import {
    DEFAULT_WS_OPTIONS,
    type EdgeWebSocketLike,
    type WebSocketOptions,
    type WSConnection,
    type WSHandler,
    type WSMiddleware,
} from './types';
import {
    pathMatches,
    readUpgradeHeader,
    UpgradeGate,
    validateMaxPayload,
    type RawUpgradeRequest,
} from './upgrade-gate';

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

const serverAppBinders = new WeakMap<object, (app: WebSocketOptions['app']) => void>();

export function bindWebSocketServerApp(server: object, app: WebSocketOptions['app']): void {
  serverAppBinders.get(server)?.(app);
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
      'verifyClient' | 'onConnection' | 'onClose' | 'onError' | 'onBackpressureDrop' | 'app'
    >
  >;
  private app?: WebSocketOptions['app'];
  private readonly upgradeGate: UpgradeGate;
  private pendingConnections = 0;
  private readonly customCallbacks: Pick<
    WebSocketOptions,
    'verifyClient' | 'onConnection' | 'onClose' | 'onError' | 'onBackpressureDrop'
  >;

  constructor(options: WebSocketOptions = {}) {
    this.app = options.app;
    serverAppBinders.set(this, (app) => {
      this.app = app;
    });
    this.resolvedOptions = {
      ...DEFAULT_WS_OPTIONS,
      ...options,
      maxPayload: validateMaxPayload(options.maxPayload ?? DEFAULT_WS_OPTIONS.maxPayload),
      clientTimeout: options.clientTimeout ?? DEFAULT_WS_OPTIONS.clientTimeout,
      maxBufferedAmount: options.maxBufferedAmount ?? DEFAULT_WS_OPTIONS.maxBufferedAmount,
    };
    if (
      typeof this.resolvedOptions.maxConnections !== 'number' ||
      !Number.isSafeInteger(this.resolvedOptions.maxConnections) ||
      this.resolvedOptions.maxConnections < 0
    ) {
      throw new NextRushError(
        `Invalid WebSocket maxConnections: expected a non-negative safe integer (0 for unlimited), received ${String(this.resolvedOptions.maxConnections)}`,
        {
          status: 400,
          code: 'WS_INVALID_OPTIONS',
          fix: 'Pass a non-negative safe integer for maxConnections (e.g. maxConnections: 10000, or 0 for unlimited).',
        },
      );
    }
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
    this.upgradeGate = new UpgradeGate({
      allowedOrigins: this.resolvedOptions.allowedOrigins,
      path: this.resolvedOptions.path,
      maxConnections: this.resolvedOptions.maxConnections,
      verifyClient: options.verifyClient,
    });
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
      this.resolvedOptions.maxRooms,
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

  handleWebSocket(ws: EdgeWebSocketLike, request: RawUpgradeRequest): void {
    const decision = this.upgradeGate.evaluatePreCheck(
      request,
      this.routes.keys(),
      this.connections.size + this.pendingConnections,
    );
    if (!decision.ok) {
      ws.close(decision.wsCloseCode, decision.reason);
      return;
    }

    const verifyResult = this.upgradeGate.evaluateVerifyClient(decision.request);
    if (verifyResult instanceof Promise) {
      this.pendingConnections++;
      let socketClosed = ws.readyState === 2 || ws.readyState === 3;
      const onClose = (): void => {
        socketClosed = true;
      };
      const releasePending = (): void => {
        ws.removeEventListener('close', onClose);
        this.pendingConnections = Math.max(0, this.pendingConnections - 1);
      };
      ws.addEventListener('close', onClose);
      void verifyResult.then(
        (outcome) => {
          releasePending();
          if (socketClosed || ws.readyState === 2 || ws.readyState === 3) {
            return;
          }
          if (!outcome.ok) {
            if (outcome.error !== undefined) this.reportError(undefined, outcome.error);
            ws.close(outcome.wsCloseCode, outcome.reason);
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
          this.onConnection(ws, decision.request, decision.path);
        },
        (err: unknown) => {
          releasePending();
          this.reportError(undefined, err);
          if (!socketClosed && ws.readyState !== 2 && ws.readyState !== 3) {
            ws.close(1011, 'Internal Server Error');
          }
        },
      );
      return;
    }

    if (!verifyResult.ok) {
      if (verifyResult.error !== undefined) this.reportError(undefined, verifyResult.error);
      ws.close(verifyResult.wsCloseCode, verifyResult.reason);
      return;
    }
    ws.accept?.();
    this.onConnection(ws, decision.request, decision.path);
  }

  handleUpgradeWeb(request: Request): Response {
    const decision = this.upgradeGate.evaluatePreCheck(
      request,
      this.routes.keys(),
      this.connections.size + this.pendingConnections,
    );
    if (!decision.ok) {
      return new Response(decision.reason, { status: decision.status });
    }

    const verifyResult = this.upgradeGate.evaluateVerifyClientSync(decision.request);
    if (!verifyResult.ok) {
      if (verifyResult.error !== undefined) this.reportError(undefined, verifyResult.error);
      return new Response(verifyResult.reason, { status: verifyResult.status });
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
    this.onConnection(server, decision.request, decision.path);
    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: unknown });
  }

  private handleUpgrade(
    request: IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): void {
    const decision = this.upgradeGate.evaluatePreCheck(
      request,
      this.routes.keys(),
      this.connections.size + this.pendingConnections,
    );
    if (!decision.ok) {
      socket.write(`HTTP/1.1 ${String(decision.status)} ${decision.reason}\r\n\r\n`);
      socket.destroy();
      return;
    }

    const path = decision.path;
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

    void Promise.resolve(this.upgradeGate.evaluateVerifyClient(decision.request)).then((outcome) => {
      verifying = false;
      if (slotReleased) return;

      if (!outcome.ok) {
        releaseSlot();
        if (outcome.error !== undefined) {
          this.reportUpgradeError(path, 'WS_UPGRADE_FAILED', outcome.error);
        }
        socket.write(`HTTP/1.1 ${String(outcome.status)} ${outcome.reason}\r\n\r\n`);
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
    });
  }

  private onConnection(
    ws: WsInstance,
    request: IncomingMessage,
    path: string,
  ): void {
    const traceCtx = parseTraceparentHeader(readUpgradeHeader(request.headers, 'traceparent'));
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
      this.app,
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

    const handle = getObserveHandle(this.app);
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
      if (pathMatches(pattern, path)) {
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
