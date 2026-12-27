import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { Connection, DEFAULT_MAX_BUFFERED_AMOUNT, utf8ByteLength } from '../connection';
import { RoomManager } from '../room-manager';
import { WebSocketServer } from '../server';
import { DEFAULT_WS_OPTIONS } from '../types';

class NodeStyleSocket extends EventEmitter {
  readyState = 1;

  send(): void {}

  close(): void {}

  count(event: string): number {
    return this.rawListeners(event).length;
  }
}

class EdgeStyleSocket {
  readyState = 1;
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const existing = this.listeners.get(type);
    if (existing) {
      existing.add(listener);
      return;
    }
    this.listeners.set(type, new Set([listener]));
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(): void {}

  close(): void {}

  dispatch(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

interface NodeHarness {
  socket: NodeStyleSocket;
  rooms: RoomManager;
  conn: Connection;
}

function nodeHarness(socket: NodeStyleSocket = new NodeStyleSocket()): NodeHarness {
  const rooms = new RoomManager();
  const conn = new Connection(socket as never, { url: '/ws', headers: {} } as never, rooms);
  return { socket, rooms, conn };
}

interface EdgeHarness {
  socket: EdgeStyleSocket;
  rooms: RoomManager;
  conn: Connection;
}

function edgeHarness(): EdgeHarness {
  const socket = new EdgeStyleSocket();
  const rooms = new RoomManager();
  const conn = new Connection(socket as never, { url: '/ws', headers: {} } as never, rooms);
  return { socket, rooms, conn };
}

describe("Connection.off detaches node socket listeners", () => {
  it('does not send when the socket buffer is at the configured high-water mark', () => {
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & { bufferedAmount: number; send: ReturnType<typeof vi.fn> };
    socket.bufferedAmount = 5;
    socket.send = vi.fn();
    const conn = new Connection(socket as never, { url: '/ws', headers: {} } as never, new RoomManager(), undefined, undefined, 5);

    conn.send('frame');

    expect(socket.send).not.toHaveBeenCalled();
  });

  it('stops delivering message frames after the handler is detached', () => {
    const { socket, conn } = nodeHarness();
    let calls = 0;
    const handler = (): void => {
      calls++;
    };

    conn.on('message', handler);
    socket.emit('message', 'first', false);
    expect(calls).toBe(1);
    expect(socket.count('message')).toBe(1);

    conn.off('message', handler);

    expect(socket.count('message')).toBe(0);
    socket.emit('message', 'second', false);
    expect(calls).toBe(1);
  });

  it('stops delivering close callbacks while still releasing rooms', () => {
    const { socket, rooms, conn } = nodeHarness();
    const closes: { code: number; reason: string }[] = [];
    const handler = (code: number, reason: string): void => {
      closes.push({ code, reason });
    };

    conn.join('lobby');
    conn.on('close', handler);

    expect(socket.count('close')).toBe(2);
    conn.off('close', handler as (...args: unknown[]) => void);
    expect(socket.count('close')).toBe(1);

    socket.emit('close', 1001, Buffer.from('going away'));

    expect(closes).toEqual([]);
    expect(conn.getRooms()).toEqual([]);
    expect(rooms.getConnections('lobby')).toEqual([]);
  });

  it('stops delivering socket errors while keeping other error handlers', () => {
    const { socket, conn } = nodeHarness();
    const detached: Error[] = [];
    const kept: Error[] = [];
    const detachedHandler = (error: Error): void => {
      detached.push(error);
    };
    const keptHandler = (error: Error): void => {
      kept.push(error);
    };

    conn.on('error', detachedHandler);
    conn.on('error', keptHandler);
    conn.off('error', detachedHandler as (...args: unknown[]) => void);

    expect(socket.count('error')).toBe(1);
    socket.emit('error', new Error('boom'));

    expect(detached).toEqual([]);
    expect(kept.map((error) => error.message)).toEqual(['boom']);
  });

  it('stops delivering ping and pong frames after detaching', () => {
    const { socket, conn } = nodeHarness();
    const pings: Buffer[] = [];
    const pongs: Buffer[] = [];
    const pingHandler = (data: Buffer): void => {
      pings.push(data);
    };
    const pongHandler = (data: Buffer): void => {
      pongs.push(data);
    };

    conn.on('ping', pingHandler);
    conn.on('pong', pongHandler);
    conn.off('ping', pingHandler as (...args: unknown[]) => void);
    conn.off('pong', pongHandler as (...args: unknown[]) => void);

    expect(socket.count('ping')).toBe(0);
    expect(socket.count('pong')).toBe(0);

    socket.emit('ping', Buffer.from('a'));
    socket.emit('pong', Buffer.from('b'));

    expect(pings).toEqual([]);
    expect(pongs).toEqual([]);
  });

  it('detaches a shared handler from one event without affecting the other event', () => {
    const { socket, conn } = nodeHarness();
    const seen: string[] = [];
    const handler = (data: Buffer): void => {
      seen.push(data.toString('utf8'));
    };

    conn.on('ping', handler);
    conn.on('pong', handler);
    conn.off('ping', handler as (...args: unknown[]) => void);

    expect(socket.count('ping')).toBe(0);
    expect(socket.count('pong')).toBe(1);

    socket.emit('ping', Buffer.from('ping-payload'));
    socket.emit('pong', Buffer.from('pong-payload'));

    expect(seen).toEqual(['pong-payload']);
  });

  it('removes one registration per off call when the same handler is registered twice', () => {
    const { socket, conn } = nodeHarness();
    const payloads: string[] = [];
    const handler = (data: unknown): void => {
      payloads.push(String(data));
    };

    conn.on('message', handler);
    conn.on('message', handler);
    expect(socket.count('message')).toBe(2);

    conn.off('message', handler);
    socket.emit('message', 'after-first-off', false);
    expect(payloads).toEqual(['after-first-off']);

    conn.off('message', handler);
    expect(socket.count('message')).toBe(0);
    socket.emit('message', 'after-second-off', false);
    expect(payloads).toEqual(['after-first-off']);
  });

  it('leaves registered handlers intact when detaching an unregistered handler', () => {
    const { socket, conn } = nodeHarness();
    const payloads: string[] = [];
    const registered = (data: unknown): void => {
      payloads.push(String(data));
    };
    const stranger = (): void => {};

    conn.on('message', registered);
    conn.off('message', stranger);

    expect(socket.count('message')).toBe(1);
    socket.emit('message', 'still-there', false);
    expect(payloads).toEqual(['still-there']);
  });

  it('does nothing when detaching from a connection with no listeners', () => {
    const { socket, conn } = nodeHarness();

    expect(() => conn.off('message', () => {})).not.toThrow();
    expect(() => conn.off('close', () => {})).not.toThrow();
    expect(socket.count('message')).toBe(0);
    expect(socket.count('close')).toBe(1);
  });

  it('falls back to removeListener when the socket exposes no off method', () => {
    const socket = new NodeStyleSocket();
    Object.defineProperty(socket, 'off', { value: undefined, configurable: true });
    const { conn } = nodeHarness(socket);
    const payloads: string[] = [];
    const handler = (data: unknown): void => {
      payloads.push(String(data));
    };

    conn.on('message', handler);
    expect(socket.count('message')).toBe(1);

    conn.off('message', handler);

    expect(socket.count('message')).toBe(0);
    socket.emit('message', 'after-off', false);
    expect(payloads).toEqual([]);
  });

  it('releases rooms once on close even when the connection is closed twice', () => {
    const { socket, rooms, conn } = nodeHarness();
    let releases = 0;
    const originalLeaveAll = rooms.leaveAll.bind(rooms);
    rooms.leaveAll = (target): void => {
      releases++;
      originalLeaveAll(target);
    };

    conn.join('lobby');
    conn.on('close', () => {});
    socket.emit('close', 1000, Buffer.from('done'));

    expect(releases).toBe(1);
    expect(rooms.getConnections('lobby')).toEqual([]);
  });
});

describe('Connection.off detaches edge socket listeners', () => {
  it('stops delivering message events after the handler is detached', () => {
    const { socket, conn } = edgeHarness();
    const payloads: string[] = [];
    const handler = (data: unknown): void => {
      payloads.push(String(data));
    };

    conn.on('message', handler);
    expect(socket.count('message')).toBe(1);

    socket.dispatch('message', { data: 'first' });
    conn.off('message', handler);

    expect(socket.count('message')).toBe(0);
    socket.dispatch('message', { data: 'second' });
    expect(payloads).toEqual(['first']);
  });

  it('detaches a shared handler from one event without affecting the other event', () => {
    const { socket, conn } = edgeHarness();
    const errors: string[] = [];
    const closes: number[] = [];
    const errorHandler = (value: unknown): void => {
      errors.push(value instanceof Error ? value.message : String(value));
    };
    const closeHandler = (code: number): void => {
      closes.push(code);
    };

    conn.on('error', errorHandler);
    conn.on('close', closeHandler);
    conn.off('error', errorHandler);

    expect(socket.count('error')).toBe(0);
    expect(socket.count('close')).toBe(2);

    socket.dispatch('error', { error: new Error('edge-boom') });
    socket.dispatch('close', { code: 1000, reason: 'bye' });

    expect(errors).toEqual([]);
    expect(closes).toEqual([1000]);
  });

  it('keeps a shared handler attached to the other event when detached from one', () => {
    const { socket, conn } = edgeHarness();
    const seen: string[] = [];
    const shared = (value: unknown): void => {
      seen.push(value instanceof Error ? value.message : String(value));
    };

    conn.on('error', shared);
    conn.on('close', shared);
    conn.off('error', shared);

    expect(socket.count('error')).toBe(0);
    expect(socket.count('close')).toBe(2);

    socket.dispatch('error', { error: new Error('edge-boom') });
    socket.dispatch('close', { code: 1000, reason: 'bye' });

    expect(seen).toEqual(['1000']);
  });

  it('releases rooms on close after the close handler is detached', () => {
    const { socket, rooms, conn } = edgeHarness();
    const closes: number[] = [];
    const handler = (code: number): void => {
      closes.push(code);
    };

    conn.join('lobby');
    conn.on('close', handler);
    conn.off('close', handler as (...args: unknown[]) => void);

    expect(socket.count('close')).toBe(1);
    socket.dispatch('close', { code: 1001, reason: 'gone' });

    expect(closes).toEqual([]);
    expect(conn.getRooms()).toEqual([]);
    expect(rooms.getConnections('lobby')).toEqual([]);
  });
});

describe('Connection.off over a real ws transport', () => {
  let httpServer: Server | undefined;
  let wss: WebSocketServer | undefined;

  afterEach(async () => {
    wss?.close();
    wss = undefined;
    if (httpServer) {
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        httpServer!.close(() => resolve());
      });
      httpServer = undefined;
    }
  });

  async function start(
    setup: (conn: Connection) => void,
  ): Promise<{ port: number; server: WebSocketServer }> {
    const server = new WebSocketServer({ path: ['/ws'], heartbeatInterval: 0 });
    wss = server;
    server.on('/ws', (conn) => setup(conn as Connection));
    const http = createServer();
    httpServer = http;
    await server.attach(http);
    const port = await new Promise<number>((resolve, reject) => {
      http.listen(0, '127.0.0.1', () => {
        const address = http.address();
        if (typeof address === 'object' && address !== null) {
          resolve(address.port);
          return;
        }
        reject(new Error('server did not bind a port'));
      });
    });
    return { port, server };
  }

  async function connect(port: number): Promise<WebSocket> {
    const client = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve());
      client.once('error', reject);
    });
    return client;
  }

  function settle(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  it('stops invoking a detached message handler for later client frames', async () => {
    let handled = 0;
    const { port } = await start((conn) => {
      const onMessage = (): void => {
        handled++;
        if (handled === 1) {
          conn.off('message', onMessage);
        }
      };
      conn.on('message', onMessage);
    });

    const client = await connect(port);
    client.send('m1');
    await settle(80);
    client.send('m2');
    await settle(80);
    client.send('m3');
    await settle(120);

    expect(handled).toBe(1);
    client.terminate();
  });

  it('keeps a live handler receiving frames while a sibling handler is detached', async () => {
    const detached: string[] = [];
    const live: string[] = [];
    const { port } = await start((conn) => {
      const detachedHandler = (data: unknown): void => {
        detached.push(String(data));
      };
      conn.on('message', detachedHandler);
      conn.on('message', (data: unknown) => {
        live.push(String(data));
      });
      conn.off('message', detachedHandler);
    });

    const client = await connect(port);
    client.send('frame-1');
    await settle(100);
    client.send('frame-2');
    await settle(120);

    expect(detached).toEqual([]);
    expect(live).toEqual(['frame-1', 'frame-2']);
    client.terminate();
  });

  it('releases rooms when the client disconnects after the close handler is detached', async () => {
    let captured: Connection | undefined;
    const closes: number[] = [];
    const { port, server } = await start((conn) => {
      captured = conn;
      conn.join('lobby');
      const closeHandler = (code: number): void => {
        closes.push(code);
      };
      conn.on('close', closeHandler);
      conn.off('close', closeHandler as (...args: unknown[]) => void);
    });

    const client = await connect(port);
    await settle(60);
    expect(captured?.getRooms()).toEqual(['lobby']);

    client.close();
    await settle(200);

    expect(closes).toEqual([]);
    expect(captured?.getRooms()).toEqual([]);
    expect(server.getConnections().length).toBe(0);
  });
});

describe('Connection backpressure and UTF-8 byte-length boundaries', () => {
  it('defaults maxBufferedAmount to 16 MiB', () => {
    expect(DEFAULT_MAX_BUFFERED_AMOUNT).toBe(16 * 1024 * 1024);
    expect(DEFAULT_WS_OPTIONS.maxBufferedAmount).toBe(16 * 1024 * 1024);
  });

  it('sends at the exact configured boundary and drops at boundary + 1 with callback', () => {
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & {
      bufferedAmount: number;
      send: ReturnType<typeof vi.fn>;
    };
    socket.send = vi.fn();
    const onDrop = vi.fn();
    const conn = new Connection(
      socket as never,
      { url: '/ws', headers: {} } as never,
      new RoomManager(),
      undefined,
      undefined,
      10,
      onDrop,
    );

    socket.bufferedAmount = 5;
    conn.send('frame');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(socket.send).toHaveBeenCalledWith('frame');
    expect(onDrop).not.toHaveBeenCalled();

    socket.bufferedAmount = 6;
    conn.send('frame');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(conn, 5, 6);
  });

  it('enforces the 16 MiB default cap when maxBufferedAmount is omitted', () => {
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & {
      bufferedAmount: number;
      send: ReturnType<typeof vi.fn>;
    };
    socket.send = vi.fn();
    const conn = new Connection(
      socket as never,
      { url: '/ws', headers: {} } as never,
      new RoomManager(),
    );

    socket.bufferedAmount = DEFAULT_MAX_BUFFERED_AMOUNT - 4;
    conn.send('test');
    expect(socket.send).toHaveBeenCalledTimes(1);

    socket.bufferedAmount = DEFAULT_MAX_BUFFERED_AMOUNT - 3;
    conn.send('test');
    expect(socket.send).toHaveBeenCalledTimes(1);
  });

  it('computes UTF-8 byte lengths across ASCII, 2-byte, 3-byte, 4-byte, and lone surrogates', () => {
    const encoder = new TextEncoder();
    const cases: [string, number][] = [
      ['', 0],
      ['hello', 5],
      ['é', 2],
      ['€', 3],
      ['中', 3],
      ['😀', 4],
      ['aé€😀', 10],
      ['\ud83d', 3],
      ['\ud83da', 4],
      ['\ude00', 3],
    ];

    for (const [input, expected] of cases) {
      expect(utf8ByteLength(input)).toBe(expected);
      expect(utf8ByteLength(input)).toBe(encoder.encode(input).byteLength);
    }
  });

  it('measures multi-byte strings accurately against maxBufferedAmount', () => {
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & {
      bufferedAmount: number;
      send: ReturnType<typeof vi.fn>;
    };
    socket.send = vi.fn();
    const onDrop = vi.fn();
    const conn = new Connection(
      socket as never,
      { url: '/ws', headers: {} } as never,
      new RoomManager(),
      undefined,
      undefined,
      10,
      onDrop,
    );

    socket.bufferedAmount = 0;
    conn.send('aé€😀');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();

    socket.bufferedAmount = 1;
    conn.send('aé€😀');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(conn, 10, 1);
  });

  it('measures Buffer and Uint8Array payloads accurately against maxBufferedAmount', () => {
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & {
      bufferedAmount: number;
      send: ReturnType<typeof vi.fn>;
    };
    socket.send = vi.fn();
    const onDrop = vi.fn();
    const conn = new Connection(
      socket as never,
      { url: '/ws', headers: {} } as never,
      new RoomManager(),
      undefined,
      undefined,
      8,
      onDrop,
    );

    const buf = Buffer.from([1, 2, 3, 4]);
    socket.bufferedAmount = 4;
    conn.send(buf);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();

    socket.bufferedAmount = 5;
    conn.send(buf);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(conn, 4, 5);

    const arr = new Uint8Array(6);
    socket.bufferedAmount = 2;
    conn.send(arr as unknown as Buffer);
    expect(socket.send).toHaveBeenCalledTimes(2);
    expect(onDrop).toHaveBeenCalledTimes(1);

    socket.bufferedAmount = 3;
    conn.send(arr as unknown as Buffer);
    expect(socket.send).toHaveBeenCalledTimes(2);
    expect(onDrop).toHaveBeenCalledTimes(2);
    expect(onDrop).toHaveBeenLastCalledWith(conn, 6, 3);
  });

  it('forwards maxBufferedAmount and onBackpressureDrop from WebSocketServer to Connection', () => {
    const onDrop = vi.fn();
    const server = new WebSocketServer({
      maxBufferedAmount: 10,
      onBackpressureDrop: onDrop,
    });
    const socket = new NodeStyleSocket() as Omit<NodeStyleSocket, 'send'> & {
      bufferedAmount: number;
      send: ReturnType<typeof vi.fn>;
    };
    socket.send = vi.fn();
    let captured: Connection | undefined;
    server.on('/ws', (conn) => {
      captured = conn as Connection;
    });

    (
      server as unknown as {
        onConnection: (ws: unknown, req: unknown, path: string) => void;
      }
    ).onConnection(socket, { url: '/ws', headers: {} }, '/ws');

    expect(captured).toBeDefined();
    socket.bufferedAmount = 6;
    captured!.send('1234');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();

    socket.bufferedAmount = 7;
    captured!.send('1234');
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(captured, 4, 7);
  });
});
