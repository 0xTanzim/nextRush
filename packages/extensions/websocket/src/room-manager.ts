import { NextRushError, toError } from '@nextrush/errors';
import {
    DEFAULT_MAX_ROOMS,
    DEFAULT_MAX_ROOMS_PER_CONNECTION,
    validateRoomName,
    type WSConnection,
} from './types';

export class MaxRoomsExceededError extends NextRushError {
  constructor(maxRooms: number, scope: 'connection' | 'global' = 'connection') {
    super(
      scope === 'global'
        ? `Server cannot exceed ${String(maxRooms)} active rooms`
        : `Connection cannot join more than ${String(maxRooms)} rooms`,
      {
        status: 400,
        code: 'WS_MAX_ROOMS_EXCEEDED',
        fix:
          scope === 'global'
            ? 'Remove unused rooms before creating a new one, or increase maxRooms.'
            : 'Leave an existing room before joining a new one, or increase maxRoomsPerConnection.',
      },
    );
    this.name = 'MaxRoomsExceededError';
  }
}

function assertNonNegativeSafeInt(name: string, value: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new NextRushError(
      `Invalid WebSocket ${name}: expected a non-negative safe integer (0 for unlimited), received ${String(value)}`,
      {
        status: 400,
        code: 'WS_INVALID_OPTIONS',
        fix: `Pass a non-negative safe integer for ${name} (e.g. ${name}: 10000, or 0 for unlimited).`,
      },
    );
  }
  return value;
}

export class RoomManager {
  private rooms = new Map<string, Set<WSConnection>>();

  private connectionRooms = new Map<WSConnection, Set<string>>();

  private maxRoomsPerConnection: number;

  private maxRooms: number;

  private onError?: (error: Error, connection?: WSConnection) => void;

  constructor(
    maxRoomsPerConnection = DEFAULT_MAX_ROOMS_PER_CONNECTION,
    onError?: (error: Error, connection?: WSConnection) => void,
    maxRooms = DEFAULT_MAX_ROOMS,
  ) {
    this.maxRoomsPerConnection = assertNonNegativeSafeInt('maxRoomsPerConnection', maxRoomsPerConnection);
    this.onError = onError;
    this.maxRooms = assertNonNegativeSafeInt('maxRooms', maxRooms);
  }

  join(connection: WSConnection, room: string): void {
    validateRoomName(room);

    const connRooms = this.connectionRooms.get(connection);
    if (
      this.maxRoomsPerConnection > 0 &&
      connRooms &&
      connRooms.size >= this.maxRoomsPerConnection &&
      !connRooms.has(room)
    ) {
      throw new MaxRoomsExceededError(this.maxRoomsPerConnection);
    }

    let roomSet = this.rooms.get(room);
    if (!roomSet) {
      if (this.maxRooms > 0 && this.rooms.size >= this.maxRooms) {
        throw new MaxRoomsExceededError(this.maxRooms, 'global');
      }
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
      } catch (err) {
        this.onError?.(toError(err), conn);
      }
    }
  }

  broadcastJson(room: string, data: unknown, exclude?: WSConnection): void {
    try {
      this.broadcast(room, JSON.stringify(data), exclude);
    } catch (err) {
      this.onError?.(toError(err));
    }
  }

  clear(): void {
    this.rooms.clear();
    this.connectionRooms.clear();
  }

  setMaxRoomsPerConnection(max: number): void {
    this.maxRoomsPerConnection = assertNonNegativeSafeInt('maxRoomsPerConnection', max);
  }

  getMaxRoomsPerConnection(): number {
    return this.maxRoomsPerConnection;
  }

  setMaxRooms(max: number): void {
    this.maxRooms = assertNonNegativeSafeInt('maxRooms', max);
  }

  getMaxRooms(): number {
    return this.maxRooms;
  }
}
