import { toError } from '@nextrush/errors';
import type { IncomingMessage } from 'node:http';
import type { RoomManager } from './room-manager';
import { WS_READY_STATE_OPEN, type EdgeWebSocketLike, type WSConnection } from './types';

const randomUUID = (): string => crypto.randomUUID();
const HAS_BUFFER = typeof globalThis.Buffer === 'function';
const TEXT_DECODER = new TextDecoder('utf-8');
const OBSERVE_HANDLE_KEY = Symbol.for('nr.observeHandle');

interface ObserveTraceHandle {
  trace?: <R>(
    name: string,
    fn: (span: unknown) => R,
    options?: {
      kind?: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
      attributes?: Record<string, string | number | boolean>;
    },
  ) => R;
}

function getObserveHandle(): ObserveTraceHandle | undefined {
  try {
    const handle = (globalThis as unknown as Partial<Record<symbol, unknown>>)[OBSERVE_HANDLE_KEY];
    if (typeof handle === 'object' && handle !== null && typeof (handle as ObserveTraceHandle).trace === 'function') {
      return handle as ObserveTraceHandle;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function toBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return new Uint8Array(0);
}

function decodeText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (HAS_BUFFER && globalThis.Buffer.isBuffer(raw)) {
    return (raw as Buffer).toString('utf8');
  }
  return TEXT_DECODER.decode(toBytes(raw));
}

function toBinaryPayload(raw: unknown): Buffer {
  if (HAS_BUFFER) {
    if (globalThis.Buffer.isBuffer(raw)) return raw;
    if (raw instanceof ArrayBuffer) return globalThis.Buffer.from(raw);
    if (ArrayBuffer.isView(raw)) return globalThis.Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return toBytes(raw) as unknown as Buffer;
}

export interface WsInstance {
  readyState: number;
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
  ping?(data?: Buffer): void;
  pong?(data?: Buffer): void;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  off?(event: string, handler: (...args: unknown[]) => void): void;
  addEventListener?(type: string, listener: (event: unknown) => void): void;
  removeEventListener?(type: string, listener: (event: unknown) => void): void;
  accept?(): void;
}

type MessageHandler = (data: string | Buffer) => void | Promise<void>;
type CloseHandler = (code: number, reason: string) => void;
type ErrorHandler = (error: Error) => void;
type PingPongHandler = (data: Buffer) => void;

export interface ConnectionTraceContext {
  readonly traceId?: string;
  readonly spanId?: string;
  readonly traceparent?: string;
}

export class Connection implements WSConnection {
  readonly id: string;
  readonly url: string;
  readonly request: IncomingMessage;

  private readonly ws: WsInstance;
  private readonly roomManager: RoomManager;
  private readonly onErrorCallback?: (connection: WSConnection, error: Error) => void;
  private readonly traceContext?: ConnectionTraceContext;
  private readonly isEdgeSocket: boolean;
  private readonly listenerMap = new WeakMap<(...args: unknown[]) => void, (event: unknown) => void>();

  constructor(
    ws: WsInstance | EdgeWebSocketLike,
    request: IncomingMessage,
    roomManager: RoomManager,
    onError?: (connection: WSConnection, error: Error) => void,
    traceContext?: ConnectionTraceContext,
  ) {
    this.id = randomUUID();
    this.url = request.url ?? '/';
    this.request = request;
    this.ws = ws as WsInstance;
    this.roomManager = roomManager;
    this.onErrorCallback = onError;
    this.traceContext = traceContext;
    this.isEdgeSocket = typeof this.ws.on !== 'function' && typeof this.ws.addEventListener === 'function';
  }

  get isOpen(): boolean {
    return this.ws.readyState === WS_READY_STATE_OPEN;
  }

  private reportError(err: unknown): void {
    this.onErrorCallback?.(this, toError(err));
  }

  send(data: string | Buffer): void {
    if (this.isOpen) {
      this.ws.send(data);
    }
  }

  json(data: unknown): void {
    try {
      this.send(JSON.stringify(data));
    } catch (err) {
      this.reportError(err);
    }
  }

  close(code = 1000, reason = 'Normal closure'): void {
    this.roomManager.leaveAll(this);
    this.ws.close(code, reason);
  }

  join(room: string): void {
    this.roomManager.join(this, room);
  }

  leave(room: string): void {
    this.roomManager.leave(this, room);
  }

  leaveAll(): void {
    this.roomManager.leaveAll(this);
  }

  getRooms(): string[] {
    return this.roomManager.getRooms(this);
  }

  broadcast(room: string, data: string | Buffer): void {
    this.roomManager.broadcast(room, data, this);
  }

  broadcastJson(room: string, data: unknown): void {
    this.roomManager.broadcastJson(room, data, this);
  }

  private invokeMessageHandler(handler: MessageHandler, payload: string | Buffer): void {
    const handle = getObserveHandle();
    const invoke = (): unknown => {
      if (handle?.trace !== undefined) {
        const attrs: Record<string, string | number | boolean> = {
          'network.protocol.name': 'websocket',
          'ws.connection.id': this.id,
        };
        if (this.traceContext?.traceId) {
          attrs['trace.parent_id'] = this.traceContext.traceId;
        }
        return handle.trace('ws.message', () => handler(payload), {
          kind: 'CONSUMER',
          attributes: attrs,
        });
      }
      return handler(payload);
    };

    try {
      const result = invoke();
      if (result !== undefined && result !== null && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>).catch((err: unknown) => {
          this.reportError(err);
        });
      }
    } catch (err) {
      this.reportError(err);
    }
  }

  on(event: 'message', handler: MessageHandler): void;
  on(event: 'close', handler: CloseHandler): void;
  on(event: 'error', handler: ErrorHandler): void;
  on(event: 'ping', handler: PingPongHandler): void;
  on(event: 'pong', handler: PingPongHandler): void;
  on(
    event: 'message' | 'close' | 'error' | 'ping' | 'pong',
    handler: MessageHandler | CloseHandler | ErrorHandler | PingPongHandler,
  ): void {
    if (this.isEdgeSocket) {
      const edgeWs = this.ws;
      switch (event) {
        case 'message': {
          const listener = (ev: unknown): void => {
            const data = (ev as { data?: unknown })?.data;
            const payload = typeof data === 'string' ? data : toBinaryPayload(data);
            this.invokeMessageHandler(handler as MessageHandler, payload);
          };
          this.listenerMap.set(handler as (...args: unknown[]) => void, listener);
          edgeWs.addEventListener?.('message', listener);
          break;
        }
        case 'close': {
          const listener = (ev: unknown): void => {
            this.roomManager.leaveAll(this);
            const closeEv = ev as { code?: unknown; reason?: unknown } | undefined;
            const code = typeof closeEv?.code === 'number' ? closeEv.code : 1000;
            const reason = typeof closeEv?.reason === 'string' ? closeEv.reason : '';
            (handler as CloseHandler)(code, reason);
          };
          this.listenerMap.set(handler as (...args: unknown[]) => void, listener);
          edgeWs.addEventListener?.('close', listener);
          break;
        }
        case 'error': {
          const listener = (ev: unknown): void => {
            const errVal = (ev as { error?: unknown })?.error ?? ev;
            (handler as ErrorHandler)(toError(errVal));
          };
          this.listenerMap.set(handler as (...args: unknown[]) => void, listener);
          edgeWs.addEventListener?.('error', listener);
          break;
        }
        case 'ping':
        case 'pong':
          break;
      }
      return;
    }

    switch (event) {
      case 'message':
        this.ws.on?.('message', (rawData: unknown, isBinary: unknown) => {
          const payload = isBinary ? toBinaryPayload(rawData) : decodeText(rawData);
          this.invokeMessageHandler(handler as MessageHandler, payload);
        });
        break;

      case 'close':
        this.ws.on?.('close', (code: unknown, reason: unknown) => {
          this.roomManager.leaveAll(this);
          const reasonStr = reason === undefined || reason === null ? '' : decodeText(reason);
          (handler as CloseHandler)(typeof code === 'number' ? code : 1000, reasonStr);
        });
        break;

      case 'error':
        this.ws.on?.('error', (error: unknown) => {
          (handler as ErrorHandler)(toError(error));
        });
        break;

      case 'ping':
        this.ws.on?.('ping', (data: unknown) => {
          (handler as PingPongHandler)(toBinaryPayload(data));
        });
        break;

      case 'pong':
        this.ws.on?.('pong', (data: unknown) => {
          (handler as PingPongHandler)(toBinaryPayload(data));
        });
        break;
    }
  }

  off(event: string, handler: (...args: unknown[]) => void): void {
    if (this.isEdgeSocket) {
      const wrapped = this.listenerMap.get(handler) ?? handler;
      this.ws.removeEventListener?.(event, wrapped);
      return;
    }
    this.ws.off?.(event, handler);
  }

  ping(data?: Buffer): void {
    if (this.isOpen) {
      this.ws.ping?.(data);
    }
  }

  pong(data?: Buffer): void {
    if (this.isOpen) {
      this.ws.pong?.(data);
    }
  }
}
