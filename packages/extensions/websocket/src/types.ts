/**
 * @nextrush/websocket - Type Definitions
 *
 * Clean, minimal types for WebSocket functionality.
 *
 * @packageDocumentation
 */

import type { IncomingMessage } from 'node:http';

/**
 * Maximum room name length to prevent memory exhaustion attacks
 */
export const MAX_ROOM_NAME_LENGTH = 256;

export const DEFAULT_MAX_ROOMS_PER_CONNECTION = 100;

/**
 * WebSocket ready state: OPEN
 */
export const WS_READY_STATE_OPEN = 1;

/**
 * WebSocket connection representing a single client
 */
export interface WSConnection {
  readonly id: string;

  readonly url: string;

  readonly isOpen: boolean;

  /** Original HTTP request that initiated the upgrade */
  readonly request: IncomingMessage;

  send(data: string | Buffer): void;

  /** Send JSON data (automatically stringified) */
  json(data: unknown): void;

  close(code?: number, reason?: string): void;

  join(room: string): void;

  leave(room: string): void;

  leaveAll(): void;

  getRooms(): string[];

  /** Broadcast to a room (excluding self) */
  broadcast(room: string, data: string | Buffer): void;

  /** Broadcast JSON to a room (excluding self) */
  broadcastJson(room: string, data: unknown): void;

  on(event: 'message', handler: (data: string | Buffer) => void): void;

  on(event: 'close', handler: (code: number, reason: string) => void): void;

  on(event: 'error', handler: (error: Error) => void): void;

  on(event: 'ping', handler: (data: Buffer) => void): void;

  on(event: 'pong', handler: (data: Buffer) => void): void;

  off(event: string, handler: (...args: unknown[]) => void): void;

  ping(data?: Buffer): void;

  pong(data?: Buffer): void;
}

export type WSHandler = (
  connection: WSConnection,
  request: IncomingMessage
) => void | Promise<void>;

export type WSMiddleware = (
  connection: WSConnection,
  request: IncomingMessage,
  next: () => void | Promise<void>
) => void | Promise<void>;

export interface WSRoute {
  path: string;

  handler: WSHandler;
}

export interface WebSocketOptions {
  /**
   * Allowed paths for WebSocket connections
   * @default ['/']
   */
  path?: string | string[];

  /**
   * Maximum message size in bytes
   * @default 1048576 (1MB)
   */
  maxPayload?: number;

  /**
   * Heartbeat interval in milliseconds (0 to disable)
   * @default 30000 (30 seconds)
   */
  heartbeatInterval?: number;

  /**
   * Client timeout in milliseconds (no pong response)
   * Connections that don't respond to ping within this time are terminated
   * @default 60000 (60 seconds)
   */
  clientTimeout?: number;

  /**
   * Maximum number of connections (0 for unlimited)
   * @default 0
   */
  maxConnections?: number;

  /**
   * Maximum rooms a single connection can join (0 for unlimited)
   * @default 100
   */
  maxRoomsPerConnection?: number;

  /**
   * Allowed origins for CORS (empty array allows all)
   * When origins are configured, requests without Origin header are denied
   * Supports wildcards: 'https://*.example.com'
   * @default []
   */
  allowedOrigins?: string[];

  /**
   * Custom client verification function
   * Return true to allow, false to reject
   */
  verifyClient?: (request: IncomingMessage) => boolean | Promise<boolean>;

  /**
   * Enable per-message deflate compression
   * @default false
   */
  perMessageDeflate?: boolean;

  /**
   * Called when a connection is established
   */
  onConnection?: (connection: WSConnection) => void;

  /**
   * Called when a connection is closed
   */
  onClose?: (connection: WSConnection, code: number, reason: string) => void;

  /**
   * Called when an error occurs
   */
  onError?: (connection: WSConnection, error: Error) => void;
}

/**
 * WebSocket server interface
 */
export interface WSServer {
  getConnections(): WSConnection[];

  getConnectionCount(): number;

  broadcast(data: string | Buffer, exclude?: WSConnection): void;

  broadcastJson(data: unknown, exclude?: WSConnection): void;

  broadcastToRoom(room: string, data: string | Buffer, exclude?: WSConnection): void;

  broadcastJsonToRoom(room: string, data: unknown, exclude?: WSConnection): void;

  getRooms(): string[];

  getRoomConnections(room: string): WSConnection[];

  closeAll(code?: number, reason?: string): void;
}

export const DEFAULT_WS_OPTIONS: Required<
  Omit<WebSocketOptions, 'verifyClient' | 'onConnection' | 'onClose' | 'onError'>
> = {
  path: ['/'],
  maxPayload: 1048576, // 1MB
  heartbeatInterval: 30000, // 30 seconds
  clientTimeout: 60000, // 60 seconds
  maxConnections: 0, // unlimited
  maxRoomsPerConnection: 100, // default limit
  allowedOrigins: [], // allow all
  perMessageDeflate: false,
};

/**
 * Escape special regex characters in a string
 * Used for origin pattern matching
 */
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Validate a room name
 * @throws TypeError if invalid
 */
export function validateRoomName(room: string): void {
  if (typeof room !== 'string') {
    throw new TypeError('Room name must be a string');
  }
  if (room.length === 0) {
    throw new TypeError('Room name cannot be empty');
  }
  if (room.length > MAX_ROOM_NAME_LENGTH) {
    throw new TypeError(
      `Room name exceeds maximum length of ${MAX_ROOM_NAME_LENGTH} characters`
    );
  }
}
