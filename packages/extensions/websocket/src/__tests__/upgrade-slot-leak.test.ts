import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { connect as netConnect } from 'node:net';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { WebSocketServer } from '../server.js';
import type { EdgeWebSocketLike } from '../types.js';

interface Harness {
  server: WebSocketServer;
  port: number;
  close: () => Promise<void>;
}

interface RawHandshakeResult {
  line: string;
  text: string;
}

const harnesses: Harness[] = [];
const clients: WebSocket[] = [];

async function startServer(
  options: ConstructorParameters<typeof WebSocketServer>[0] = {},
): Promise<Harness> {
  const server = new WebSocketServer(options);
  server.on('/', () => {});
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
  const harness: Harness = {
    server,
    port,
    close: async () => {
      server.close();
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
  harnesses.push(harness);
  return harness;
}

function readPendingConnections(server: WebSocketServer): number {
  return (server as unknown as { pendingConnections: number }).pendingConnections;
}

function rawHandshake(
  port: number,
  headers: { key?: string; version?: string } = {},
): Promise<RawHandshakeResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const socket = netConnect({ host: '127.0.0.1', port });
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
    const timer = setTimeout(finish, 2000);
    socket.on('connect', () => {
      const lines = [
        'GET / HTTP/1.1',
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${headers.key ?? 'dGhlIHNhbXBsZSBub25jZQ=='}`,
        `Sec-WebSocket-Version: ${headers.version ?? '13'}`,
      ];
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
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

function connect(port: number): Promise<WebSocket> {
  const client = new WebSocket(`ws://127.0.0.1:${port}/`);
  clients.push(client);
  return new Promise<WebSocket>((resolve, reject) => {
    client.once('open', () => resolve(client));
    client.once('error', reject);
  });
}

function createEdgeSocket(): {
  socket: EdgeWebSocketLike;
  accepted: () => boolean;
  closed: () => { code?: number; reason?: string } | null;
} {
  let accepted = false;
  let closed: { code?: number; reason?: string } | null = null;
  const socket: EdgeWebSocketLike = {
    readyState: 1,
    accept() {
      accepted = true;
    },
    send() {},
    close(code?: number, reason?: string) {
      closed = { code, reason };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  return {
    socket,
    accepted: () => accepted,
    closed: () => closed,
  };
}

afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.terminate();
  }
  for (const harness of harnesses.splice(0).reverse()) {
    await harness.close();
  }
});

describe('WebSocket upgrade slot accounting under malformed handshakes', () => {
  it('accepts a valid upgrade at capacity after malformed handshakes consumed the budget', async () => {
    const onConnection = vi.fn();
    const { port } = await startServer({ maxConnections: 3, heartbeatInterval: 0, onConnection });

    const malformed = await Promise.all([
      rawHandshake(port, { key: 'not-a-valid-key' }),
      rawHandshake(port, { version: '12' }),
      rawHandshake(port, { key: '' }),
    ]);
    for (const result of malformed) {
      expect(result.line).toBe('HTTP/1.1 400 Bad Request');
    }

    const valid = await rawHandshake(port);
    expect(valid.line).toBe('HTTP/1.1 101 Switching Protocols');
    expect(onConnection).toHaveBeenCalledTimes(1);
  });

  it('returns pendingConnections to zero after malformed handshakes without a heartbeat sweep', async () => {
    const { server, port } = await startServer({ maxConnections: 3, heartbeatInterval: 0 });

    await Promise.all([
      rawHandshake(port, { key: 'not-a-valid-key' }),
      rawHandshake(port, { version: '12' }),
      rawHandshake(port, { key: 'short' }),
    ]);

    await vi.waitFor(() => {
      expect(readPendingConnections(server)).toBe(0);
    });
    expect(server.getConnectionCount()).toBe(0);
  });

  it('keeps serving unlimited upgrades after malformed handshakes when maxConnections is 0', async () => {
    const onConnection = vi.fn();
    const { server, port } = await startServer({ maxConnections: 0, heartbeatInterval: 0, onConnection });

    await Promise.all([
      rawHandshake(port, { key: 'not-a-valid-key' }),
      rawHandshake(port, { version: '12' }),
    ]);

    const first = await connect(port);
    const second = await connect(port);

    expect(server.getConnectionCount()).toBe(2);
    expect(onConnection).toHaveBeenCalledTimes(2);
    expect(first.readyState).toBe(WebSocket.OPEN);
    expect(second.readyState).toBe(WebSocket.OPEN);
    expect(readPendingConnections(server)).toBe(0);
  });

  it('admits exactly maxConnections concurrent valid clients and frees the slot on close', async () => {
    const { server, port } = await startServer({ maxConnections: 2, heartbeatInterval: 0 });

    const [first, second] = await Promise.all([connect(port), connect(port)]);

    await vi.waitFor(() => {
      expect(server.getConnectionCount()).toBe(2);
    });
    expect(readPendingConnections(server)).toBe(0);

    const overCapacity = await rawHandshake(port);
    expect(overCapacity.line).toBe('HTTP/1.1 503 Service Unavailable');
    expect(server.getConnectionCount()).toBe(2);

    const closed = new Promise<void>((resolve) => {
      first.once('close', () => resolve());
    });
    first.close(1000, 'done');
    await closed;

    await vi.waitFor(() => {
      expect(server.getConnectionCount()).toBe(1);
    });

    const admitted = await rawHandshake(port);
    expect(admitted.line).toBe('HTTP/1.1 101 Switching Protocols');
    expect(second.readyState).toBe(WebSocket.OPEN);
  });

  it('releases the pending slot when the async verifyClient resolves false or rejects', async () => {
    const denier = await startServer({
      heartbeatInterval: 0,
      verifyClient: async () => false,
    });

    const denied = createEdgeSocket();
    denier.server.handleWebSocket(denied.socket, new Request('http://127.0.0.1/'));

    await vi.waitFor(() => {
      expect(readPendingConnections(denier.server)).toBe(0);
    });
    expect(denied.accepted()).toBe(false);
    expect(denied.closed()).toEqual({ code: 1008, reason: 'Unauthorized' });

    const thrower = await startServer({
      heartbeatInterval: 0,
      verifyClient: async () => {
        throw new Error('verify client exploded');
      },
    });

    const failed = createEdgeSocket();
    thrower.server.handleWebSocket(failed.socket, new Request('http://127.0.0.1/'));

    await vi.waitFor(() => {
      expect(readPendingConnections(thrower.server)).toBe(0);
    });
    expect(failed.accepted()).toBe(false);
    expect(failed.closed()).toEqual({ code: 1011, reason: 'Internal Server Error' });
  });

  it('restores shared edge capacity after a malformed node handshake released its slot', async () => {
    const { server, port } = await startServer({ maxConnections: 1, heartbeatInterval: 0 });

    const malformed = await rawHandshake(port, { key: 'not-a-valid-key' });
    expect(malformed.line).toBe('HTTP/1.1 400 Bad Request');

    await vi.waitFor(() => {
      expect(readPendingConnections(server)).toBe(0);
    });

    const edge = createEdgeSocket();
    server.handleWebSocket(edge.socket, new Request('http://127.0.0.1/'));

    expect(edge.accepted()).toBe(true);
    expect(edge.closed()).toBeNull();
    expect(server.getConnectionCount()).toBe(1);
  });

  it('removes the upgrade cleanup listeners once a socket becomes a live connection', async () => {
    const server = new WebSocketServer({ heartbeatInterval: 0 });
    server.on('/', () => {});

    let upgraded = 0;
    (server as unknown as { wss: unknown }).wss = {
      handleUpgrade: (
        _req: IncomingMessage,
        socket: Socket,
        _head: Buffer,
        cb: (ws: unknown) => void,
      ) => {
        upgraded += 1;
        socket.emit('upgrade');
        cb({
          readyState: 1,
          send() {},
          close() {},
          on() {},
          off() {},
        });
      },
    };

    const socket = new EventEmitter() as unknown as Socket & EventEmitter;
    socket.write = () => true;
    socket.destroy = () => socket;

    const baselineClose = socket.listenerCount('close');
    const baselineError = socket.listenerCount('error');

    const handleUpgrade = (
      server as unknown as { handleUpgrade: (r: IncomingMessage, s: Socket, h: Buffer) => void }
    ).handleUpgrade.bind(server);
    handleUpgrade(
      { url: '/', headers: { host: '127.0.0.1' } } as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );

    await vi.waitFor(() => {
      expect(upgraded).toBe(1);
      expect(server.getConnectionCount()).toBe(1);
    });

    expect(readPendingConnections(server)).toBe(0);
    expect(socket.listenerCount('close')).toBe(baselineClose);
    expect(socket.listenerCount('error')).toBe(baselineError);
  });

  it('releases the reserved slot and destroys the socket when handleUpgrade throws synchronously', async () => {
    const onError = vi.fn();
    const server = new WebSocketServer({ heartbeatInterval: 0, onError });
    server.on('/', () => {});

    (server as unknown as { wss: unknown }).wss = {
      handleUpgrade: () => {
        throw new Error('handleUpgrade exploded');
      },
    };

    const socket = new EventEmitter() as unknown as Socket & EventEmitter;
    const writes: string[] = [];
    socket.write = (chunk: string) => {
      writes.push(chunk);
      return true;
    };
    const destroy = vi.fn();
    socket.destroy = destroy;

    const handleUpgrade = (
      server as unknown as { handleUpgrade: (r: IncomingMessage, s: Socket, h: Buffer) => void }
    ).handleUpgrade.bind(server);
    handleUpgrade(
      { url: '/', headers: { host: '127.0.0.1' } } as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });

    expect(readPendingConnections(server)).toBe(0);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(server.getConnectionCount()).toBe(0);
    expect(socket.listenerCount('close')).toBe(0);
    expect(socket.listenerCount('error')).toBe(0);
    expect(writes).toEqual(['HTTP/1.1 500 Internal Server Error\r\n\r\n']);
  });
});
