import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { Connection } from '../connection';
import { MaxRoomsExceededError, RoomManager } from '../room-manager';
import { WebSocketServer } from '../server';
import { DEFAULT_WS_OPTIONS, type EdgeWebSocketLike } from '../types';

class RealEventTargetWebSocket extends EventTarget implements EdgeWebSocketLike {
  readyState = 1;
  accepted = false;
  closed: { code?: number; reason?: string } | null = null;
  private readonly tracked = new Map<string, Set<EventListenerOrEventListenerObject>>();

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (listener !== null) {
      let set = this.tracked.get(type);
      if (!set) {
        set = new Set();
        this.tracked.set(type, set);
      }
      set.add(listener);
    }
    super.addEventListener(type, listener, options);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    if (listener !== null) {
      this.tracked.get(type)?.delete(listener);
    }
    super.removeEventListener(type, listener, options);
  }

  accept(): void {
    this.accepted = true;
  }

  send(): void {}

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
    this.readyState = 3;
  }

  listenerCount(type: string): number {
    return this.tracked.get(type)?.size ?? 0;
  }

  dispatchClose(code = 1000, reason = 'bye'): void {
    this.readyState = 3;
    const ev = Object.assign(new Event('close'), { code, reason });
    this.dispatchEvent(ev);
  }

  dispatchMessage(data: string): void {
    const ev = Object.assign(new Event('message'), { data });
    this.dispatchEvent(ev);
  }
}

class NodeEmitterSocket extends EventEmitter {
  readyState = 1;
  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function createFakeConnection(id: string) {
  return {
    id,
    url: '/ws',
    isOpen: true,
    request: {} as never,
    send: vi.fn(),
    json: vi.fn(),
    close: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    leaveAll: vi.fn(),
    getRooms: vi.fn(() => []),
    broadcast: vi.fn(),
    broadcastJson: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    ping: vi.fn(),
    pong: vi.fn(),
  };
}

function readPendingConnections(server: WebSocketServer): number {
  return (server as unknown as { pendingConnections: number }).pendingConnections;
}

describe('Edge WebSocket close dispatch on a real WHATWG EventTarget', () => {
  it('invokes every registered close listener exactly once and releases rooms', async () => {
    const ws = new RealEventTargetWebSocket();
    const rooms = new RoomManager();
    const conn = new Connection(ws, { url: '/ws', headers: {} } as never, rooms);

    const events: string[] = [];
    conn.join('alpha');
    conn.on('close', (code, reason) => {
      events.push(`first:${String(code)}:${reason}`);
      expect(conn.getRooms()).toEqual([]);
    });
    conn.on('close', (code, reason) => {
      events.push(`second:${String(code)}:${reason}`);
    });
    const onMessage = vi.fn();
    conn.on('message', onMessage);

    ws.dispatchClose(1006, 'dropped');
    ws.dispatchClose(1006, 'dropped-again');
    ws.dispatchMessage('late-frame');

    expect(events).toEqual(['first:1006:dropped', 'second:1006:dropped']);
    expect(onMessage).not.toHaveBeenCalled();
    expect(rooms.getConnections('alpha')).toEqual([]);

    await Promise.resolve();

    expect(ws.listenerCount('close')).toBe(0);
    expect(ws.listenerCount('message')).toBe(0);

    const afterClose = vi.fn();
    conn.on('close', afterClose);
    conn.on('message', afterClose);
    expect(ws.listenerCount('close')).toBe(0);
    expect(ws.listenerCount('message')).toBe(0);

    ws.dispatchClose(1000, 'third');
    ws.dispatchMessage('after-close');
    expect(afterClose).not.toHaveBeenCalled();
  });

  it('fires user close handlers, server onClose, and releases connection slots on handleWebSocket', async () => {
    const onClose = vi.fn();
    const userClose = vi.fn();
    const wss = new WebSocketServer({
      maxConnections: 1,
      allowedOrigins: ['*'],
      onClose,
    });
    wss.on('/ws', (conn) => {
      conn.join('lobby');
      conn.on('close', userClose);
    });

    const ws1 = new RealEventTargetWebSocket();
    wss.handleWebSocket(ws1, new Request('https://app.example/ws'));

    expect(ws1.accepted).toBe(true);
    expect(wss.getConnectionCount()).toBe(1);
    expect(wss.getRoomConnections('lobby')).toHaveLength(1);

    ws1.dispatchClose(1001, 'going away');

    expect(userClose).toHaveBeenCalledTimes(1);
    expect(userClose).toHaveBeenCalledWith(1001, 'going away');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(expect.anything(), 1001, 'going away');
    expect(wss.getConnectionCount()).toBe(0);
    expect(wss.getRooms()).toEqual([]);

    await Promise.resolve();
    expect(ws1.listenerCount('close')).toBe(0);

    const ws2 = new RealEventTargetWebSocket();
    wss.handleWebSocket(ws2, new Request('https://app.example/ws'));
    expect(ws2.accepted).toBe(true);
    expect(wss.getConnectionCount()).toBe(1);
  });

  it('keeps Node EventEmitter close listeners idempotent across duplicate close events', async () => {
    const socket = new NodeEmitterSocket();
    const rooms = new RoomManager();
    const conn = new Connection(socket as never, { url: '/ws', headers: {} } as never, rooms);

    const first = vi.fn();
    const second = vi.fn();
    const onMessage = vi.fn();

    conn.join('node-room');
    conn.on('close', first);
    conn.on('close', second);
    conn.on('message', onMessage);

    socket.emit('close', 1000, Buffer.from('done'));
    socket.emit('close', 1000, Buffer.from('duplicate'));
    socket.emit('message', 'after-close', false);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(onMessage).not.toHaveBeenCalled();
    expect(rooms.getConnections('node-room')).toEqual([]);

    await Promise.resolve();
    expect(socket.listenerCount('close')).toBe(0);
    expect(socket.listenerCount('message')).toBe(0);

    conn.on('close', first);
    expect(socket.listenerCount('close')).toBe(0);
  });
});

describe('WebSocket bounded defaults and global maxRooms enforcement', () => {
  it('defaults maxConnections to a finite positive cap and keeps explicit 0 unlimited', () => {
    expect(Number.isSafeInteger(DEFAULT_WS_OPTIONS.maxConnections)).toBe(true);
    expect(DEFAULT_WS_OPTIONS.maxConnections).toBeGreaterThan(0);

    const wss = new WebSocketServer({ maxConnections: 0, allowedOrigins: ['*'] });
    wss.on('/ws', () => {});
    const first = new RealEventTargetWebSocket();
    const second = new RealEventTargetWebSocket();
    wss.handleWebSocket(first, new Request('https://app.example/ws'));
    wss.handleWebSocket(second, new Request('https://app.example/ws'));
    expect(wss.getConnectionCount()).toBe(2);
  });

  it('enforces global maxRooms across distinct connections while allowing existing rooms and reuse', () => {
    const manager = new RoomManager(10, undefined, 2);
    const c1 = createFakeConnection('c1');
    const c2 = createFakeConnection('c2');
    const c3 = createFakeConnection('c3');

    manager.join(c1, 'room-a');
    manager.join(c2, 'room-b');

    expect(() => manager.join(c3, 'room-c')).toThrow(MaxRoomsExceededError);
    try {
      manager.join(c3, 'room-c');
    } catch (err) {
      expect(err).toBeInstanceOf(MaxRoomsExceededError);
      expect((err as MaxRoomsExceededError).code).toBe('WS_MAX_ROOMS_EXCEEDED');
      expect((err as MaxRoomsExceededError).fix).toContain('maxRooms');
    }

    manager.join(c3, 'room-a');
    expect(manager.getRoomSize('room-a')).toBe(2);

    manager.leave(c2, 'room-b');
    expect(manager.getAllRooms()).toEqual(['room-a']);

    manager.join(c3, 'room-c');
    expect(manager.getAllRooms().sort()).toEqual(['room-a', 'room-c']);
  });

  it('rejects negative, NaN, Infinity, and fractional maxRooms or maxConnections values fail-closed', () => {
    for (const bad of [-1, -100, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => new RoomManager(10, undefined, bad)).toThrow(/WS_INVALID_OPTIONS|Invalid/);
      expect(() => new WebSocketServer({ maxRooms: bad })).toThrow();
      expect(() => new WebSocketServer({ maxConnections: bad })).toThrow();
      const mgr = new RoomManager(10, undefined, 5);
      expect(() => mgr.setMaxRooms(bad)).toThrow();
    }
  });

  it('allows unlimited global rooms when maxRooms is explicitly 0 and forwards maxRooms from WebSocketServer', () => {
    const unlimited = new RoomManager(0, undefined, 0);
    const c1 = createFakeConnection('c1');
    for (let i = 0; i < 150; i++) {
      unlimited.join(c1, `room-${String(i)}`);
    }
    expect(unlimited.getAllRooms()).toHaveLength(150);

    const wss = new WebSocketServer({
      allowedOrigins: ['*'],
      maxRoomsPerConnection: 10,
      maxRooms: 1,
    });
    const conns: Connection[] = [];
    wss.on('/ws', (conn) => {
      conns.push(conn as Connection);
    });
    wss.handleWebSocket(new RealEventTargetWebSocket(), new Request('https://app.example/ws'));
    wss.handleWebSocket(new RealEventTargetWebSocket(), new Request('https://app.example/ws'));

    conns[0]!.join('only-room');
    expect(() => conns[1]!.join('second-room')).toThrow(MaxRoomsExceededError);
    conns[1]!.join('only-room');
    expect(wss.getRoomConnections('only-room')).toHaveLength(2);
  });
});

describe('Edge async verifyClient race on disconnect', () => {
  it('aborts acceptance and releases pending slot if close event fires before verifyClient resolves', async () => {
    let resolveVerify!: (allowed: boolean) => void;
    const onConnection = vi.fn();
    const wss = new WebSocketServer({
      maxConnections: 1,
      allowedOrigins: ['*'],
      onConnection,
      verifyClient: () =>
        new Promise<boolean>((resolve) => {
          resolveVerify = resolve;
        }),
    });
    wss.on('/ws', () => {});

    const ws = new RealEventTargetWebSocket();
    wss.handleWebSocket(ws, new Request('https://app.example/ws'));
    expect(readPendingConnections(wss)).toBe(1);

    ws.dispatchClose(1006, 'client vanished');
    resolveVerify(true);

    await vi.waitFor(() => {
      expect(readPendingConnections(wss)).toBe(0);
    });

    expect(ws.accepted).toBe(false);
    expect(onConnection).not.toHaveBeenCalled();
    expect(wss.getConnectionCount()).toBe(0);
    expect(ws.listenerCount('close')).toBe(0);
  });

  it('aborts acceptance if readyState transitions to CLOSING or CLOSED without a close event', async () => {
    for (const terminalState of [2, 3]) {
      let resolveVerify!: (allowed: boolean) => void;
      const onConnection = vi.fn();
      const wss = new WebSocketServer({
        maxConnections: 1,
        allowedOrigins: ['*'],
        onConnection,
        verifyClient: () =>
          new Promise<boolean>((resolve) => {
            resolveVerify = resolve;
          }),
      });
      wss.on('/ws', () => {});

      const ws = new RealEventTargetWebSocket();
      wss.handleWebSocket(ws, new Request('https://app.example/ws'));
      ws.readyState = terminalState;
      resolveVerify(true);

      await vi.waitFor(() => {
        expect(readPendingConnections(wss)).toBe(0);
      });

      expect(ws.accepted).toBe(false);
      expect(onConnection).not.toHaveBeenCalled();
      expect(wss.getConnectionCount()).toBe(0);
      expect(ws.listenerCount('close')).toBe(0);
    }
  });

  it('releases pending slot and removes listener when async verifyClient rejects', async () => {
    const onError = vi.fn();
    const onConnection = vi.fn();
    const wss = new WebSocketServer({
      maxConnections: 1,
      allowedOrigins: ['*'],
      onError,
      onConnection,
      verifyClient: async () => {
        throw new Error('verify rejected');
      },
    });
    wss.on('/ws', () => {});

    const ws = new RealEventTargetWebSocket();
    wss.handleWebSocket(ws, new Request('https://app.example/ws'));

    await vi.waitFor(() => {
      expect(readPendingConnections(wss)).toBe(0);
    });

    expect(ws.accepted).toBe(false);
    expect(ws.closed).toEqual({ code: 1011, reason: 'Internal Server Error' });
    expect(onConnection).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(ws.listenerCount('close')).toBe(0);
  });
});
