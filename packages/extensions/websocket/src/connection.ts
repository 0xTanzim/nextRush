import { toError } from '@nextrush/errors';
import type { IncomingMessage } from 'node:http';
import type { RoomManager } from './room-manager';
import { getObserveHandle } from './observe-handle';
import {
  DEFAULT_MAX_BUFFERED_AMOUNT,
  WS_READY_STATE_OPEN,
  type EdgeWebSocketLike,
  type WebSocketOptions,
  type WSConnection,
} from './types';

export { DEFAULT_MAX_BUFFERED_AMOUNT };

const randomUUID = (): string => crypto.randomUUID();
const HAS_BUFFER = typeof globalThis.Buffer === 'function';
const TEXT_DECODER = new TextDecoder('utf-8');

export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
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
    return (raw).toString('utf8');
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
  bufferedAmount?: number;
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
  ping?(data?: Buffer): void;
  pong?(data?: Buffer): void;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  off?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
  addEventListener?(type: string, listener: (event: unknown) => void): void;
  removeEventListener?(type: string, listener: (event: unknown) => void): void;
  accept?(): void;
}

type MessageHandler = (data: string | Buffer) => void | Promise<void>;
type CloseHandler = (code: number, reason: string) => void;
type ErrorHandler = (error: Error) => void;
type PingPongHandler = (data: Buffer) => void;
type RawListener = (...args: unknown[]) => void;
type Binder = (listener: RawListener) => void;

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
  private readonly listenerMap = new Map<string, Map<RawListener, RawListener[]>>();
  private readonly socketSupportsOff: boolean;
  private closed = false;
  private readonly maxBufferedAmount: number;
  private readonly onBackpressureDrop?: (
    connection: WSConnection,
    droppedBytes: number,
    bufferedAmount: number,
  ) => void;
  private readonly app?: WebSocketOptions['app'];

  constructor(
    ws: WsInstance | EdgeWebSocketLike,
    request: IncomingMessage,
    roomManager: RoomManager,
    onError?: (connection: WSConnection, error: Error) => void,
    traceContext?: ConnectionTraceContext,
    maxBufferedAmount = DEFAULT_MAX_BUFFERED_AMOUNT,
    onBackpressureDrop?: (
      connection: WSConnection,
      droppedBytes: number,
      bufferedAmount: number,
    ) => void,
    app?: WebSocketOptions['app'],
  ) {
    this.id = randomUUID();
    this.url = request.url ?? '/';
    this.request = request;
    this.ws = ws;
    this.roomManager = roomManager;
    this.onErrorCallback = onError;
    this.traceContext = traceContext;
    this.maxBufferedAmount = maxBufferedAmount;
    this.onBackpressureDrop = onBackpressureDrop;
    this.app = app;
    this.isEdgeSocket = typeof this.ws.on !== 'function' && typeof this.ws.addEventListener === 'function';
    this.socketSupportsOff = !this.isEdgeSocket && typeof this.ws.off === 'function';

    if (this.isEdgeSocket) {
      this.ws.addEventListener?.('close', this.handleSocketClosed);
      return;
    }

    this.ws.on?.('close', this.handleSocketClosed);
  }

  private readonly handleSocketClosed = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.roomManager.leaveAll(this);
    this.detachListenersExceptClose();
    // WHATWG EventTarget skips listeners removed during dispatch, so defer close detachment until after this turn.
    queueMicrotask(this.finalizeClosedListeners);
  };

  private readonly finalizeClosedListeners = (): void => {
    this.detachAllListeners();
    this.detachRawListener('close', this.handleSocketClosed);
    this.listenerMap.clear();
  };

  private detachListenersExceptClose(): void {
    for (const [event, byHandler] of this.listenerMap) {
      if (event === 'close') continue;
      for (const wrappers of byHandler.values()) {
        for (const listener of wrappers) {
          this.detachRawListener(event, listener);
        }
      }
      this.listenerMap.delete(event);
    }
  }

  private detachAllListeners(): void {
    for (const [event, byHandler] of this.listenerMap) {
      for (const wrappers of byHandler.values()) {
        for (const listener of wrappers) {
          this.detachRawListener(event, listener);
        }
      }
    }
  }

  private detachRawListener(event: string, listener: RawListener): void {
    if (this.isEdgeSocket) {
      this.ws.removeEventListener?.(event, listener);
      return;
    }
    if (this.socketSupportsOff) {
      this.ws.off?.(event, listener);
      return;
    }
    this.ws.removeListener?.(event, listener);
  }

  private bindRawListener(event: string, handler: RawListener, listener: RawListener): void {
    let byHandler = this.listenerMap.get(event);
    if (!byHandler) {
      const created = new Map<RawListener, RawListener[]>();
      this.listenerMap.set(event, created);
      byHandler = created;
    }
    let wrappers = byHandler.get(handler);
    if (!wrappers) {
      const created: RawListener[] = [];
      byHandler.set(handler, created);
      wrappers = created;
    }
    wrappers.push(listener);

    if (this.isEdgeSocket) {
      this.ws.addEventListener?.(event, listener);
      return;
    }
    this.ws.on?.(event, listener);
  }

  get isOpen(): boolean {
    return this.ws.readyState === WS_READY_STATE_OPEN;
  }

  private reportError(err: unknown): void {
    this.onErrorCallback?.(this, toError(err));
  }

  send(data: string | Buffer): void {
    if (this.isOpen) {
      const bufferedAmount = this.ws.bufferedAmount;
      const dataBytes = typeof data === 'string' ? utf8ByteLength(data) : data.byteLength;
      if (
        typeof bufferedAmount === 'number' &&
        bufferedAmount + dataBytes > this.maxBufferedAmount
      ) {
        this.onBackpressureDrop?.(this, dataBytes, bufferedAmount);
        return;
      }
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
    try {
      this.ws.close(code, reason);
    } catch (err) {
      this.reportError(err);
    }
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
    const handle = getObserveHandle(this.app);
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
  on(event: 'ping' | 'pong', handler: PingPongHandler): void;
  on(
    event: 'message' | 'close' | 'error' | 'ping' | 'pong',
    handler: MessageHandler | CloseHandler | ErrorHandler | PingPongHandler,
  ): void {
    if (this.closed) {
      return;
    }

    const binder: Binder = (listener: RawListener): void => {
      this.bindRawListener(event, handler as RawListener, listener);
    };

    if (this.isEdgeSocket) {
      switch (event) {
        case 'message': {
          binder((ev: unknown): void => {
            const data = (ev as { data?: unknown } | undefined)?.data;
            const payload = typeof data === 'string' ? data : toBinaryPayload(data);
            this.invokeMessageHandler(handler as MessageHandler, payload);
          });
          break;
        }
        case 'close': {
          let called = false;
          binder((ev: unknown): void => {
            if (called) return;
            called = true;
            const closeEv = ev as { code?: unknown; reason?: unknown } | undefined;
            const code = typeof closeEv?.code === 'number' ? closeEv.code : 1000;
            const reason = typeof closeEv?.reason === 'string' ? closeEv.reason : '';
            (handler as CloseHandler)(code, reason);
          });
          break;
        }
        case 'error': {
          binder((ev: unknown): void => {
            const errVal = (ev as { error?: unknown } | undefined)?.error ?? ev;
            (handler as ErrorHandler)(toError(errVal));
          });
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
        binder((rawData: unknown, isBinary: unknown): void => {
          const payload = isBinary ? toBinaryPayload(rawData) : decodeText(rawData);
          this.invokeMessageHandler(handler as MessageHandler, payload);
        });
        break;

      case 'close': {
        let called = false;
        binder((code: unknown, reason: unknown): void => {
          if (called) return;
          called = true;
          const reasonStr = reason === undefined || reason === null ? '' : decodeText(reason);
          (handler as CloseHandler)(typeof code === 'number' ? code : 1000, reasonStr);
        });
        break;
      }

      case 'error':
        binder((error: unknown): void => {
          (handler as ErrorHandler)(toError(error));
        });
        break;

      case 'ping':
        binder((data: unknown): void => {
          (handler as PingPongHandler)(toBinaryPayload(data));
        });
        break;

      case 'pong':
        binder((data: unknown): void => {
          (handler as PingPongHandler)(toBinaryPayload(data));
        });
        break;
    }
  }

  off(event: string, handler: (...args: unknown[]) => void): void {
    const byHandler = this.listenerMap.get(event);
    const wrappers = byHandler?.get(handler);
    if (!byHandler || !wrappers || wrappers.length === 0) {
      return;
    }

    const listener = wrappers.pop();
    if (listener === undefined) {
      return;
    }
    if (wrappers.length === 0) {
      byHandler.delete(handler);
    }
    if (byHandler.size === 0) {
      this.listenerMap.delete(event);
    }

    this.detachRawListener(event, listener);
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
