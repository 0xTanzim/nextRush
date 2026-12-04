/**
 * @nextrush/websocket - Room Manager
 *
 * Manages WebSocket rooms/channels for organized message broadcasting.
 *
 * @packageDocumentation
 */

import {
    DEFAULT_MAX_ROOMS_PER_CONNECTION,
    validateRoomName,
    type WSConnection,
} from './types';

/**
 * Error thrown when a connection tries to join too many rooms
 */
export class MaxRoomsExceededError extends Error {
  constructor(maxRooms: number) {
    super(`Connection cannot join more than ${maxRooms} rooms`);
    this.name = 'MaxRoomsExceededError';
  }
}

/**
 * Room manager for WebSocket connections
 *
 * Provides channel/room functionality for organized messaging:
 * - Join/leave rooms
 * - Broadcast to rooms
 * - Room membership tracking
 */
export class RoomManager {
  private rooms = new Map<string, Set<WSConnection>>();

  private connectionRooms = new Map<WSConnection, Set<string>>();

  /** Maximum rooms per connection (0 = unlimited) */
  private maxRoomsPerConnection: number;

  constructor(maxRoomsPerConnection = DEFAULT_MAX_ROOMS_PER_CONNECTION) {
    this.maxRoomsPerConnection = maxRoomsPerConnection;
  }

  /**
   * Add a connection to a room
   * @throws TypeError if room name is invalid
   * @throws MaxRoomsExceededError if connection is in too many rooms
   */
  join(connection: WSConnection, room: string): void {
    validateRoomName(room);

    const connRooms = this.connectionRooms.get(connection);
    if (
      this.maxRoomsPerConnection > 0 &&
      connRooms &&
      connRooms.size >= this.maxRoomsPerConnection &&
      !connRooms.has(room) // Allow rejoining same room
    ) {
      throw new MaxRoomsExceededError(this.maxRoomsPerConnection);
    }

    let roomSet = this.rooms.get(room);
    if (!roomSet) {
      roomSet = new Set();
      this.rooms.set(room, roomSet);
    }
    roomSet.add(connection);

    let roomsForConn = connRooms;
    if (!roomsForConn) {
      roomsForConn = new Set();
      this.connectionRooms.set(connection, roomsForConn);
    }
    roomsForConn.add(room);
  }

  leave(connection: WSConnection, room: string): void {
    const roomSet = this.rooms.get(room);
    if (roomSet) {
      roomSet.delete(connection);
      if (roomSet.size === 0) {
        this.rooms.delete(room);
      }
    }

    const connRooms = this.connectionRooms.get(connection);
    if (connRooms) {
      connRooms.delete(room);
      if (connRooms.size === 0) {
        this.connectionRooms.delete(connection);
      }
    }
  }

  leaveAll(connection: WSConnection): void {
    const connRooms = this.connectionRooms.get(connection);
    if (!connRooms) return;

    for (const room of connRooms) {
      const roomSet = this.rooms.get(room);
      if (roomSet) {
        roomSet.delete(connection);
        if (roomSet.size === 0) {
          this.rooms.delete(room);
        }
      }
    }

    this.connectionRooms.delete(connection);
  }

  getRooms(connection: WSConnection): string[] {
    const connRooms = this.connectionRooms.get(connection);
    return connRooms ? Array.from(connRooms) : [];
  }

  getConnections(room: string): WSConnection[] {
    const roomSet = this.rooms.get(room);
    return roomSet ? Array.from(roomSet) : [];
  }

  getAllRooms(): string[] {
    return Array.from(this.rooms.keys());
  }

  getRoomSize(room: string): number {
    return this.rooms.get(room)?.size ?? 0;
  }

  isInRoom(connection: WSConnection, room: string): boolean {
    const roomSet = this.rooms.get(room);
    return roomSet?.has(connection) ?? false;
  }

  broadcast(
    room: string,
    data: string | Buffer,
    exclude?: WSConnection
  ): void {
    const roomSet = this.rooms.get(room);
    if (!roomSet) return;

    for (const conn of roomSet) {
      if (exclude && conn === exclude) continue;
      try {
        conn.send(data);
      } catch {
        // Connection may be closed, ignore errors
      }
    }
  }

  broadcastJson(room: string, data: unknown, exclude?: WSConnection): void {
    try {
      this.broadcast(room, JSON.stringify(data), exclude);
    } catch {
      // JSON.stringify can fail on circular references or BigInt
      // Silently ignore to prevent crashing the server
    }
  }

  clear(): void {
    this.rooms.clear();
    this.connectionRooms.clear();
  }

  setMaxRoomsPerConnection(max: number): void {
    this.maxRoomsPerConnection = max;
  }

  getMaxRoomsPerConnection(): number {
    return this.maxRoomsPerConnection;
  }
}
