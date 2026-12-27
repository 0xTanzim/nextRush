import { createServer, type Server } from 'node:http';
import { connect as netConnect } from 'node:net';
import type { ExtensionContext } from '@nextrush/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { Connection } from '../connection';
import { MaxRoomsExceededError, RoomManager } from '../room-manager';
import { WebSocketServer } from '../server';
import type { WSConnection } from '../types';
import {
    DEFAULT_WS_OPTIONS,
    escapeRegex,
    MAX_ROOM_NAME_LENGTH,
    validateRoomName,
} from '../types';

interface WithHeartbeatTimer {
  heartbeatTimer: (NodeJS.Timeout & { hasRef?: () => boolean }) | null;
}

function createMockConnection(id: string): WSConnection {
  return {
    id,
    url: '/test',
    isOpen: true,
    request: {} as any,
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

describe('RoomManager', () => {
  let roomManager: RoomManager;

  beforeEach(() => {
    roomManager = new RoomManager();
  });

  describe('join', () => {
    it('adds connections to rooms, shared and multiple at once', () => {
      const conn1 = createMockConnection('conn-1');
      const conn2 = createMockConnection('conn-2');
      roomManager.join(conn1, 'room-1');
      roomManager.join(conn2, 'room-1');
      roomManager.join(conn1, 'room-2');

      expect(roomManager.getAllRooms()).toEqual(['room-1', 'room-2']);
      expect(roomManager.getConnections('room-1')).toEqual([conn1, conn2]);
      expect(roomManager.getRoomSize('room-1')).toBe(2);
      expect(roomManager.getRooms(conn1)).toEqual(['room-1', 'room-2']);
    });

    it('should reject room name exceeding max length', () => {
      const conn = createMockConnection('conn-1');
      const longName = 'a'.repeat(MAX_ROOM_NAME_LENGTH + 1);
      expect(() => roomManager.join(conn, longName)).toThrow(TypeError);
      expect(() => roomManager.join(conn, longName)).toThrow('exceeds maximum length');
    });

    it('should accept room name at max length', () => {
      const conn = createMockConnection('conn-1');
      const maxName = 'a'.repeat(MAX_ROOM_NAME_LENGTH);
      roomManager.join(conn, maxName);
      expect(roomManager.isInRoom(conn, maxName)).toBe(true);
    });

    it('should throw MaxRoomsExceededError when limit reached', () => {
      const maxRooms = 3;
      const manager = new RoomManager(maxRooms);
      const conn = createMockConnection('conn-1');

      manager.join(conn, 'room-1');
      manager.join(conn, 'room-2');
      manager.join(conn, 'room-3');

      expect(() => manager.join(conn, 'room-4')).toThrow(MaxRoomsExceededError);
    });

    it('should allow rejoining same room without throwing', () => {
      const maxRooms = 3;
      const manager = new RoomManager(maxRooms);
      const conn = createMockConnection('conn-1');

      manager.join(conn, 'room-1');
      manager.join(conn, 'room-2');
      manager.join(conn, 'room-3');

      manager.join(conn, 'room-1');

      expect(manager.getRooms(conn)).toEqual(['room-1', 'room-2', 'room-3']);
      expect(manager.getRoomSize('room-1')).toBe(1);
      expect(manager.getConnections('room-1')).toEqual([conn]);
      expect(manager.isInRoom(conn, 'room-1')).toBe(true);
    });

    it('should allow unlimited rooms when maxRoomsPerConnection is 0', () => {
      const manager = new RoomManager(0);
      const conn = createMockConnection('conn-1');

      for (let i = 0; i < 200; i++) {
        manager.join(conn, `room-${i}`);
      }

      expect(manager.getRooms(conn)).toHaveLength(200);
    });
  });

  describe('leave', () => {
    it('removes the connection and deletes the empty room', () => {
      const conn = createMockConnection('conn-1');
      roomManager.join(conn, 'room-1');
      roomManager.leave(conn, 'room-1');

      expect(roomManager.getConnections('room-1')).toEqual([]);
      expect(roomManager.getAllRooms()).toEqual([]);
      expect(roomManager.getRooms(conn)).toEqual([]);
    });
  });

  describe('leaveAll', () => {
    it('should remove connection from all rooms', () => {
      const conn = createMockConnection('conn-1');
      roomManager.join(conn, 'room-1');
      roomManager.join(conn, 'room-2');
      roomManager.leaveAll(conn);

      expect([
        roomManager.getRooms(conn),
        roomManager.getAllRooms(),
        roomManager.getConnections('room-1'),
      ]).toEqual([[], [], []]);
    });
  });

  describe('broadcast', () => {
    it('should send to all connections in room', () => {
      const conn1 = createMockConnection('conn-1');
      const conn2 = createMockConnection('conn-2');

      roomManager.join(conn1, 'room-1');
      roomManager.join(conn2, 'room-1');

      roomManager.broadcast('room-1', 'hello');

      expect(conn1.send).toHaveBeenCalledWith('hello');
      expect(conn2.send).toHaveBeenCalledWith('hello');
    });

    it('should exclude specified connection', () => {
      const conn1 = createMockConnection('conn-1');
      const conn2 = createMockConnection('conn-2');

      roomManager.join(conn1, 'room-1');
      roomManager.join(conn2, 'room-1');

      roomManager.broadcast('room-1', 'hello', conn1);

      expect(conn1.send).not.toHaveBeenCalled();
      expect(conn2.send).toHaveBeenCalledWith('hello');
    });
  });

  describe('isInRoom', () => {
    it('returns exact membership for joined and unjoined connections', () => {
      const conn = createMockConnection('conn-1');
      const stranger = createMockConnection('conn-2');
      roomManager.join(conn, 'room-1');

      expect(roomManager.isInRoom(conn, 'room-1')).toBe(true);
      expect(roomManager.isInRoom(stranger, 'room-1')).toBe(false);
      expect(roomManager.isInRoom(conn, 'room-2')).toBe(false);
    });
  });

  describe('clear', () => {
    it('should remove all rooms and connections', () => {
      const conn = createMockConnection('conn-1');
      roomManager.join(conn, 'room-1');
      roomManager.join(conn, 'room-2');
      roomManager.clear();

      expect([
        roomManager.getAllRooms(),
        roomManager.getRooms(conn),
        roomManager.getConnections('room-1'),
      ]).toEqual([[], [], []]);
    });
  });

  describe('broadcastJson', () => {
    it('should handle JSON.stringify errors gracefully', () => {
      const onError = vi.fn();
      const manager = new RoomManager(100, onError);
      const conn = createMockConnection('conn-1');
      manager.join(conn, 'room-1');

      const circular: Record<string, unknown> = {};
      circular.self = circular;

      manager.broadcastJson('room-1', circular);

      expect(conn.send).not.toHaveBeenCalled();
      expect(vi.mocked(conn.send).mock.calls).toHaveLength(0);
      expect(onError).toHaveBeenCalledTimes(1);
      const [error, errorConnection] = onError.mock.calls[0]!;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('circular');
      expect(errorConnection).toBeUndefined();
      expect(manager.isInRoom(conn, 'room-1')).toBe(true);
    });
  });

  describe('setMaxRoomsPerConnection', () => {
    it('should update max rooms limit', () => {
      roomManager.setMaxRoomsPerConnection(5);
      expect(roomManager.getMaxRoomsPerConnection()).toBe(5);
    });
  });
});

describe('validateRoomName', () => {
  it('should accept valid room names', () => {
    expect(validateRoomName('chat')).toBeUndefined();
    expect(validateRoomName('room-123')).toBeUndefined();
    expect(validateRoomName('user:alice')).toBeUndefined();
    expect(validateRoomName('a')).toBeUndefined();
    expect(validateRoomName('a'.repeat(MAX_ROOM_NAME_LENGTH))).toBeUndefined();
  });

  it('should reject non-string values', () => {
    expect(() => validateRoomName(null as unknown as string)).toThrow('must be a string');
    expect(() => validateRoomName(123 as unknown as string)).toThrow('must be a string');
    expect(() => validateRoomName(undefined as unknown as string)).toThrow('must be a string');
  });

  it('should reject empty strings', () => {
    expect(() => validateRoomName('')).toThrow(TypeError);
    expect(() => validateRoomName('')).toThrow('cannot be empty');
  });

  it('should reject strings exceeding max length', () => {
    const longName = 'a'.repeat(MAX_ROOM_NAME_LENGTH + 1);
    expect(() => validateRoomName(longName)).toThrow('exceeds maximum length');
  });
});

describe('escapeRegex', () => {
  it('should escape special regex characters', () => {
    expect(escapeRegex('.')).toBe('\\.');
    expect(escapeRegex('.*')).toBe('\\.\\*');
    expect(escapeRegex('example.com')).toBe('example\\.com');
    expect(escapeRegex('a+b')).toBe('a\\+b');
    expect(escapeRegex('a?b')).toBe('a\\?b');
    expect(escapeRegex('[abc]')).toBe('\\[abc\\]');
    expect(escapeRegex('(a|b)')).toBe('\\(a\\|b\\)');
    expect(escapeRegex('^start$end')).toBe('\\^start\\$end');
  });

  it('should not modify alphanumeric characters', () => {
    expect(escapeRegex('abc123')).toBe('abc123');
    expect(escapeRegex('hello-world')).toBe('hello-world');
  });
});

describe('createWebSocket', () => {
  it('creates an empty exact server and registers routes and middleware returning this', async () => {
    const { createWebSocket } = await import('../index');
    const wss = createWebSocket();
    expect(wss).toBeInstanceOf(WebSocketServer);
    expect([wss.getConnectionCount(), wss.getConnections(), wss.getRooms()]).toEqual([0, [], []]);
    for (const method of ['on', 'use', 'upgrade', 'broadcast'] as const) {
      expect(typeof wss[method]).toBe('function');
    }
    const handler = vi.fn();
    const middleware = vi.fn();
    expect(wss.on('/chat', handler)).toBe(wss);
    expect(wss.use(middleware)).toBe(wss);
    const internals = wss as unknown as { routes: Map<string, unknown>; middlewares: unknown[] };
    expect([...internals.routes.entries()]).toEqual([['/chat', handler]]);
    expect(internals.middlewares).toEqual([middleware]);
  });

  it('upgrade() returns middleware that calls next exactly once', async () => {
    const { createWebSocket } = await import('../index');
    const middleware = createWebSocket().upgrade();
    const next = vi.fn(() => Promise.resolve());
    const result = middleware({}, next);
    expect(typeof middleware).toBe('function');
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    await expect(result).resolves.toBeUndefined();
  });
});

describe('WebSocketServer options', () => {
  it('resolves custom scalar options and defaults exactly', async () => {
    const { createWebSocket } = await import('../index');
    const wss = createWebSocket({ heartbeatInterval: 60000, maxPayload: 2 * 1024 * 1024, maxConnections: 1000 });
    const resolved = (wss as unknown as { resolvedOptions: Record<string, unknown> }).resolvedOptions;
    expect(resolved).toEqual({
      path: ['/'],
      maxPayload: 2 * 1024 * 1024,
      heartbeatInterval: 60000,
      clientTimeout: 60000,
      maxConnections: 1000,
      maxRooms: 10000,
      maxRoomsPerConnection: 100,
      maxBufferedAmount: 16 * 1024 * 1024,
      allowedOrigins: [],
      perMessageDeflate: false,
    });
    expect(wss.getConnectionCount()).toBe(0);
  });

  it('enforces verifyClient before web upgrade with exact 401', async () => {
    const { createWebSocket } = await import('../index');
    const verifyClient = vi.fn(() => false);
    const wss = createWebSocket({ verifyClient });
    wss.on('/ws', () => {});
    const response = wss.handleUpgradeWeb(new Request('https://example.com/ws'));
    expect([response.status, verifyClient.mock.calls.length, wss.getConnectionCount()]).toEqual([401, 1, 0]);
    await expect(response.text()).resolves.toBe('Unauthorized');
  });

  it('applies maxRoomsPerConnection and allowedOrigins exactly', async () => {
    const { createWebSocket } = await import('../index');
    const wss = createWebSocket({
      maxRoomsPerConnection: 50,
      allowedOrigins: ['https://example.com', 'https://*.example.com'],
    });
    const roomManager = (wss as unknown as { roomManager: RoomManager }).roomManager;
    expect(roomManager.getMaxRoomsPerConnection()).toBe(50);
    expect(wss.getRooms()).toEqual([]);
    const internals = wss as unknown as {
      resolvedOptions: { allowedOrigins: string[] };
      upgradeGate: {
        originPolicy: {
          allowAllOrigins: boolean;
          exactOrigins: ReadonlySet<string>;
          singleWildcardOrigins: readonly [string, string][];
        };
        verifyOrigin: (req: unknown) => boolean;
      };
    };
    const { originPolicy } = internals.upgradeGate;
    expect(internals.resolvedOptions.allowedOrigins).toEqual(['https://example.com', 'https://*.example.com']);
    expect([...originPolicy.exactOrigins]).toEqual(['https://example.com']);
    expect(originPolicy.singleWildcardOrigins).toEqual([['https://', '.example.com']]);
    expect([
      internals.upgradeGate.verifyOrigin({ headers: { origin: 'https://app.example.com' } }),
      internals.upgradeGate.verifyOrigin({ headers: { origin: 'https://evil.example.com.attacker.test' } }),
    ]).toEqual([true, false]);
    expect(originPolicy.allowAllOrigins).toBe(false);
  });
});

describe('WebSocketServer API', () => {
  it('exposes the exact empty-state API surface', async () => {
    const { createWebSocket } = await import('../index');
    const wss = createWebSocket();
    for (const method of ['getConnections', 'getConnectionCount', 'broadcast', 'broadcastJson', 'getRooms', 'closeAll', 'close'] as const) {
      expect(typeof wss[method]).toBe('function');
    }
    expect([wss.getConnectionCount(), wss.getConnections(), wss.getRooms()]).toEqual([0, [], []]);
  });
});

describe('WebSocketServer heartbeat unref (F-04a, D4a)', () => {
  let httpServer: Server;

  beforeEach(() => {
    httpServer = createServer();
  });

  afterEach(() => {
    httpServer.close();
  });

  it('unrefs the heartbeat interval so it never keeps the event loop alive', async () => {
    const wss = new WebSocketServer({ heartbeatInterval: 10 });

    await wss.attach(httpServer);

    const { heartbeatTimer } = wss as unknown as WithHeartbeatTimer;

    expect(heartbeatTimer).not.toBeNull();
    expect(heartbeatTimer?.hasRef()).toBe(false);

    wss.close();
  });

  it('does not start a heartbeat timer when heartbeatInterval is disabled', async () => {
    const wss = new WebSocketServer({ heartbeatInterval: 0 });

    await wss.attach(httpServer);

    const { heartbeatTimer } = wss as unknown as WithHeartbeatTimer;
    expect(heartbeatTimer).toBeNull();

    wss.close();
  });
});

describe('createWebSocketExtension (F-04b, D4b)', () => {
  let httpServer: Server;

  beforeEach(() => {
    httpServer = createServer();
  });

  afterEach(() => {
    httpServer.close();
  });

  function fakeCtx() {
    const decorate = vi.fn();
    return { ctx: { decorate } as unknown as ExtensionContext, decorate };
  }

  it('decorates the app with the underlying WebSocketServer under `wss`', async () => {
    const { createWebSocketExtension } = await import('../index');
    const { ctx, decorate } = fakeCtx();

    const ext = createWebSocketExtension();
    expect(ext.name).toBe('websocket');

    await ext.setup(ctx);

    expect(decorate).toHaveBeenCalledWith('wss', expect.any(WebSocketServer));
  });

  it('destroy() calls the underlying WebSocketServer close(), clearing the heartbeat', async () => {
    const { createWebSocketExtension } = await import('../index');
    const { ctx, decorate } = fakeCtx();

    const ext = createWebSocketExtension({ heartbeatInterval: 10 });
    await ext.setup(ctx);

    const wss = decorate.mock.calls[0]![1] as WebSocketServer;
    await wss.attach(httpServer);

    const closeSpy = vi.spyOn(wss, 'close');
    const { heartbeatTimer } = wss as unknown as WithHeartbeatTimer;
    expect(heartbeatTimer).not.toBeNull();

    await ext.destroy?.({} as never);

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect((wss as unknown as WithHeartbeatTimer).heartbeatTimer).toBeNull();
  });

  it('createWebSocket() (the existing factory) remains unchanged — still returns a plain WebSocketServer', async () => {
    const { createWebSocket } = await import('../index');
    const wss = createWebSocket();

    expect(wss).toBeInstanceOf(WebSocketServer);
    expect((wss as unknown as { setup?: unknown }).setup).toBeUndefined();
    expect((wss as unknown as { name?: unknown }).name).toBeUndefined();
  });
});

describe('Exports', () => {
  it('should export all required types and classes', async () => {
    const exports = await import('../index');

    expect(typeof exports.createWebSocket).toBe('function');
    expect(typeof exports.createWebSocketExtension).toBe('function');

    expect(exports.WebSocketServer).toBe(WebSocketServer);
    expect(exports.Connection).toBe(Connection);
    expect(exports.RoomManager).toBe(RoomManager);
    expect(exports.MaxRoomsExceededError).toBe(MaxRoomsExceededError);

    expect(exports.MAX_ROOM_NAME_LENGTH).toBe(256);
    expect(exports.DEFAULT_MAX_ROOMS_PER_CONNECTION).toBe(100);
    expect(exports.WS_READY_STATE_OPEN).toBe(1);
    expect(exports.DEFAULT_WS_OPTIONS).toBe(DEFAULT_WS_OPTIONS);
    expect(exports.DEFAULT_WS_OPTIONS).toEqual({
      path: ['/'],
      maxPayload: 1048576,
      heartbeatInterval: 30000,
      clientTimeout: 60000,
      maxConnections: 10000,
      maxRooms: 10000,
      maxRoomsPerConnection: 100,
      maxBufferedAmount: 16 * 1024 * 1024,
      allowedOrigins: [],
      perMessageDeflate: false,
    });
  });
});

describe('WebSocketServer adversarial exact behaviour', () => {
  let clients: WebSocket[] = [];

  afterEach(() => {
    for (const client of clients) {
      client.terminate();
    }
    clients = [];
  });

  async function withServer<T>(
    options: ConstructorParameters<typeof WebSocketServer>[0],
    onRoute: (server: WebSocketServer) => void,
    run: (server: WebSocketServer, port: number) => Promise<T>,
  ): Promise<T> {
    const server = new WebSocketServer(options);
    onRoute(server);
    const httpServer = createServer();
    await server.attach(httpServer);
    const port = await new Promise<number>((resolve, reject) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const address = httpServer.address();
        if (typeof address === 'object' && address !== null) {
          resolve(address.port);
        } else {
          reject(new Error('ephemeral server did not bind a port'));
        }
      });
    });
    try {
      return await run(server, port);
    } finally {
      server.close();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  }

  function rawUpgrade(port: number, origin?: string): Promise<{ line: string; text: string }> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ line: text.split('\r\n')[0] ?? '', text });
      };
      const socket = netConnect({ host: '127.0.0.1', port });
      const timer = setTimeout(finish, 1500);
      socket.on('connect', () => {
        const lines = [
          'GET / HTTP/1.1',
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
        ];
        if (origin !== undefined) {
          lines.push(`Origin: ${origin}`);
        }
        socket.write(lines.join('\r\n') + '\r\n\r\n');
      });
      socket.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        if (Buffer.concat(chunks).toString('utf8').includes('\r\n\r\n')) {
          finish();
        }
      });
      socket.on('close', finish);
      socket.on('error', finish);
    });
  }

  async function connect(port: number): Promise<WebSocket> {
    const client = new WebSocket(`ws://127.0.0.1:${port}/`);
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve());
      client.once('error', reject);
    });
    return client;
  }

  const nextMessage = (client: WebSocket): Promise<string> =>
    new Promise((resolve) => {
      client.once('message', (data) => resolve(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8')));
    });
  const waitClose = (client: WebSocket): Promise<{ code: number; reason: string }> =>
    new Promise((resolve) => {
      client.once('close', (code, reason) => {
        resolve({ code, reason: reason.toString() });
      });
    });
  const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  it('refuses upgrades with exact status lines for bad origin, missing origin, and failed verifyClient', async () => {
    const cases = [
      { options: { allowedOrigins: ['https://trusted.example'] }, origin: 'https://evil.attacker.example', line: 'HTTP/1.1 403 Forbidden', connections: 0 },
      { options: { allowedOrigins: ['https://trusted.example'] }, origin: undefined, line: 'HTTP/1.1 403 Forbidden', connections: 0 },
      { options: { verifyClient: () => false }, origin: undefined, line: 'HTTP/1.1 401 Unauthorized', connections: 0 },
      { options: { allowedOrigins: ['https://trusted.example'] }, origin: 'https://trusted.example', line: 'HTTP/1.1 101 Switching Protocols', connections: 1 },
    ];
    for (const testCase of cases) {
      const onConnection = vi.fn();
      await withServer({ ...testCase.options, onConnection }, (server) => {
        server.on('/', () => {});
      }, async (server, port) => {
        const refused = await rawUpgrade(port, testCase.origin);
        expect(refused.line).toBe(testCase.line);
        if (testCase.connections === 0) {
          expect(refused.text).toBe(`${testCase.line}\r\n\r\n`);
          expect(server.getConnectionCount()).toBe(0);
        }
        await vi.waitFor(() => {
          expect(onConnection).toHaveBeenCalledTimes(testCase.connections);
        });
      });
    }
  });

  it('closes oversized single and fragmented messages with exact 1009 and no delivery', async () => {
    const senders: ((client: WebSocket) => void)[] = [
      (client) => client.send('123456789'),
      (client) => {
        const frame = client as unknown as { send(data: string, options: object): void };
        frame.send('12345', { fin: false });
        frame.send('67890', { fin: true, opcode: 0 });
      },
    ];
    for (const send of senders) {
      const messages: string[] = [];
      await withServer({ maxPayload: 8 }, (server) => {
        server.on('/', (connection) => {
          connection.on('message', (data) => {
            messages.push(data.toString());
          });
        });
      }, async (server, port) => {
        const client = await connect(port);
        const closed = waitClose(client);
        send(client);
        await expect(closed).resolves.toEqual({ code: 1009, reason: '' });
        expect(messages).toEqual([]);
        await vi.waitFor(() => {
          expect(server.getConnectionCount()).toBe(0);
        });
      });
    }
  });

  it('closed twice server-side delivers exactly one close frame with exact code and reason', async () => {
    let serverConnection: WSConnection | undefined;
    await withServer({}, (server) => {
      server.on('/', (connection) => {
        serverConnection = connection;
        connection.join('room-1');
      });
    }, async (server, port) => {
      const client = await connect(port);
      await vi.waitFor(() => {
        expect(serverConnection).toBeInstanceOf(Connection);
      });
      const events: { code: number; reason: string }[] = [];
      const closed = new Promise<void>((resolve) => {
        client.once('close', (code, reason) => {
          events.push({ code, reason: reason.toString() });
          resolve();
        });
      });
      serverConnection!.close(1000, 'bye');
      serverConnection!.close(1000, 'bye');
      expect(server.getRooms()).toEqual([]);
      expect(serverConnection!.isOpen).toBe(false);
      await closed;
      expect(events).toEqual([{ code: 1000, reason: 'bye' }]);
      await vi.waitFor(() => {
        expect(server.getConnectionCount()).toBe(0);
      });
    });
  });

  it('delivers exact text and binary payloads and exact JSON replies', async () => {
    const received: (string | Buffer)[] = [];
    await withServer({}, (server) => {
      server.on('/', (connection) => {
        connection.on('message', (data) => {
          received.push(data);
          if (typeof data === 'string') {
            connection.json({ echo: data });
          } else {
            connection.send('binary-ok');
          }
        });
      });
    }, async (_server, port) => {
      const client = await connect(port);
      const jsonReply = nextMessage(client);
      client.send('hello exact');
      await expect(jsonReply).resolves.toBe('{"echo":"hello exact"}');
      const binaryReply = nextMessage(client);
      client.send(Buffer.from([0, 1, 2, 255]));
      await expect(binaryReply).resolves.toBe('binary-ok');
      expect(received[0]).toBe('hello exact');
      expect(Buffer.compare(received[1] as Buffer, Buffer.from([0, 1, 2, 255]))).toBe(0);
      const closed = waitClose(client);
      client.close(1000, 'done');
      await expect(closed).resolves.toEqual({ code: 1000, reason: 'done' });
    });
  });

  it('isolates a throwing subscriber and sends exact JSON to the rest', () => {
    const onError = vi.fn();
    const manager = new RoomManager(100, onError);
    const order: string[] = [];
    const slow = createMockConnection('slow-1');
    vi.mocked(slow.send).mockImplementation(() => {
      order.push('slow');
      throw new Error('slow subscriber boom');
    });
    const fast = createMockConnection('fast-1');
    vi.mocked(fast.send).mockImplementation(() => {
      order.push('fast');
    });
    manager.join(slow, 'room-1');
    manager.join(fast, 'room-1');
    manager.broadcast('room-1', 'exact-payload');
    manager.broadcastJson('room-1', { a: 1, b: [2, 3] });

    expect(order).toEqual(['slow', 'fast', 'slow', 'fast']);
    expect(fast.send).toHaveBeenCalledTimes(2);
    expect(fast.send).toHaveBeenNthCalledWith(1, 'exact-payload');
    expect(fast.send).toHaveBeenNthCalledWith(2, '{"a":1,"b":[2,3]}');
    expect(slow.send).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls.map((call) => (call[0] as Error).message)).toEqual([
      'slow subscriber boom',
      'slow subscriber boom',
    ]);
    expect(onError.mock.calls.map((call) => call[1])).toEqual([slow, slow]);
  });

  it('50 real clients in rooms receive exact interleaved broadcasts despite one throwing consumer, with zero leaks', async () => {
    const onError = vi.fn();
    const connectionByIndex = new Map<number, WSConnection>();
    const received: string[][] = Array.from({ length: 50 }, () => []);
    const closeCounts = new Array<number>(50).fill(0);
    await withServer({ onError }, (server) => {
      server.on('/', (connection) => {
        connection.on('message', (data) => {
          const index = Number(data.toString());
          connectionByIndex.set(index, connection);
          connection.join(index % 2 ? 'room-b' : 'room-a');
        });
      });
    }, async (server, port) => {
      const clientList: WebSocket[] = [];
      for (let i = 0; i < 50; i++) {
        const client = await connect(port);
        clientList.push(client);
        client.on('message', (data) => {
          received[i]!.push(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8'));
        });
        client.once('close', () => {
          closeCounts[i] = closeCounts[i]! + 1;
        });
        client.send(String(i));
      }
      await vi.waitFor(() => {
        expect(server.getRoomConnections('room-a')).toHaveLength(25);
        expect(server.getRoomConnections('room-b')).toHaveLength(25);
      });
      const victim = connectionByIndex.get(7)!;
      (victim as unknown as { send: (data: string) => void }).send = () => {
        throw new Error('client-7 sink boom');
      };
      for (let round = 0; round < 5; round++) {
        server.broadcastToRoom('room-a', `A${round}`);
        server.broadcastToRoom('room-b', `B${round}`);
        await delay((round * 7) % 5);
      }
      await vi.waitFor(() => {
        expect(received.flat()).toHaveLength(49 * 5);
      });
      for (let i = 0; i < 50; i++) {
        expect(received[i]).toEqual(
          i === 7 ? [] : Array.from({ length: 5 }, (_unused, round) => `${i % 2 ? 'B' : 'A'}${round}`),
        );
      }
      expect(onError).toHaveBeenCalledTimes(5);
      expect(onError.mock.calls.map((call) => (call[1] as Error).message)).toEqual(
        Array.from({ length: 5 }, () => 'client-7 sink boom'),
      );
      expect(onError.mock.calls.map((call) => call[0])).toEqual(
        Array.from({ length: 5 }, () => victim),
      );
      const allClosed = Promise.all(clientList.map((client) => waitClose(client)));
      for (const client of clientList) {
        client.close(1000, 'done');
      }
      await expect(allClosed).resolves.toEqual(
        Array.from({ length: 50 }, () => ({ code: 1000, reason: 'done' })),
      );
      await vi.waitFor(() => {
        expect(server.getConnectionCount()).toBe(0);
      });
      expect(server.getRooms()).toEqual([]);
      expect(closeCounts).toEqual(Array.from({ length: 50 }, () => 1));
    });
  });

  it('matches single-wildcard origins without RegExp while blocking delimiter smuggling', () => {
    const server = new WebSocketServer({
      allowedOrigins: ['https://*.example.com'],
    });
    const verify = (origin: string | undefined) =>
      (
        server as unknown as { upgradeGate: { verifyOrigin: (req: unknown) => boolean } }
      ).upgradeGate.verifyOrigin({
        headers: origin === undefined ? {} : { origin },
      });

    expect(verify('https://app.example.com')).toBe(true);
    expect(verify('https://sub.app.example.com')).toBe(true);
    expect(verify('https://.example.com')).toBe(false);
    expect(verify('https://evil.example.com.attacker.com')).toBe(false);
    expect(verify('https://user@app.example.com')).toBe(false);
    expect(verify('https://app.example.com:8443')).toBe(false);
    expect(verify(undefined)).toBe(false);
  });
});
