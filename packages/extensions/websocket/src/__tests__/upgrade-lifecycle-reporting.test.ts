import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Connection } from '../connection';
import { RoomManager } from '../room-manager';
import { WebSocketServer } from '../server';
import type { WSConnection } from '../types';

type UpgradeFn = (request: IncomingMessage, socket: Socket, head: Buffer) => void;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T = boolean>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeSocket(): {
  socket: Socket & EventEmitter;
  writes: string[];
  destroy: ReturnType<typeof vi.fn>;
} {
  const socket = new EventEmitter() as Socket & EventEmitter;
  const writes: string[] = [];
  socket.write = ((chunk: string): boolean => {
    writes.push(chunk);
    return true;
  }) as Socket['write'];
  const destroy = vi.fn();
  socket.destroy = destroy as unknown as Socket['destroy'];
  return { socket, writes, destroy };
}

function readPendingConnections(server: WebSocketServer): number {
  return (server as unknown as { pendingConnections: number }).pendingConnections;
}

function invokeUpgrade(server: WebSocketServer, socket: Socket): void {
  const handleUpgrade = (server as unknown as { handleUpgrade: UpgradeFn }).handleUpgrade.bind(
    server,
  ) as UpgradeFn;
  handleUpgrade({ url: '/', headers: { host: '127.0.0.1' } } as IncomingMessage, socket, Buffer.alloc(0));
}

class NodeStyleSocket extends EventEmitter {
  readyState = 1;

  send(): void {}

  close(): void {}

  count(event: string): number {
    return this.rawListeners(event).length;
  }
}

const servers: WebSocketServer[] = [];

function track(server: WebSocketServer): WebSocketServer {
  servers.push(server);
  return server;
}

function upgradeFailingServer(): { server: WebSocketServer; onError: ReturnType<typeof vi.fn> } {
  const onError = vi.fn();
  const server = track(new WebSocketServer({ heartbeatInterval: 0, onError }));
  server.on('/', () => {});
  return { server, onError };
}

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
  }
});

describe('upgrade failure reporting carries identifiable context', () => {
  it('reports a failed handshake through onError with a coded error and no connection', async () => {
    const { server, onError } = upgradeFailingServer();
    (server as unknown as { wss: unknown }).wss = {
      handleUpgrade: () => {
        throw new Error('ws handshake exploded');
      },
      close: () => {},
    };

    const { socket, writes, destroy } = fakeSocket();
    invokeUpgrade(server, socket);

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });

    const [connection, reportedError] = onError.mock.calls[0] as [
      unknown,
      Error & { code?: string; cause?: unknown },
    ];
    expect(connection).toBeUndefined();
    expect(reportedError.code).toBe('WS_UPGRADE_FAILED');
    expect((reportedError.cause as Error).message).toBe('ws handshake exploded');
    expect(reportedError.message).toContain('/');
    expect(writes).toEqual(['HTTP/1.1 500 Internal Server Error\r\n\r\n']);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(readPendingConnections(server)).toBe(0);
  });

  it('keeps live-connection failures attached to the connection that produced them', async () => {
    const received: Array<{ connection: WSConnection | undefined; error: Error }> = [];
    const server = track(
      new WebSocketServer({
        heartbeatInterval: 0,
        onError: (connection: WSConnection | undefined, error: Error) => {
          received.push({ connection, error });
        },
      }),
    );

    const connection = new Connection(
      { readyState: 1, send() {}, close() {}, on() {}, off() {} },
      { url: '/chat', headers: {} } as IncomingMessage,
      new RoomManager(100),
      (conn, error) => {
        received.push({ connection: conn, error });
      },
    );
    server.on('/', () => {});

    connection.json((() => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      return circular;
    })());

    expect(received).toHaveLength(1);
    expect(received[0]!.connection).toBe(connection);
    expect(received[0]!.error).toBeInstanceOf(Error);
    expect(server.getConnectionCount()).toBe(0);
  });
});

describe('upgrade slot ownership during the handshake window', () => {
  it('reports a raw socket error during the handshake and releases the reserved slot exactly once', async () => {
    const pendingVerify = deferred<boolean>();
    const onError = vi.fn();
    const server = track(
      new WebSocketServer({
        heartbeatInterval: 0,
        onError,
        verifyClient: () => pendingVerify.promise,
      }),
    );
    server.on('/', () => {});

    const { socket, destroy } = fakeSocket();
    invokeUpgrade(server, socket);
    expect(readPendingConnections(server)).toBe(1);

    socket.emit('error', new Error('handshake socket reset'));

    expect(onError).toHaveBeenCalledTimes(1);
    const reported = onError.mock.calls[0]![1] as Error & { code?: string; cause?: unknown };
    expect(reported.code).toBe('WS_HANDSHAKE_SOCKET_ERROR');
    expect((reported.cause as Error).message).toBe('handshake socket reset');
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(readPendingConnections(server)).toBe(0);

    socket.emit('close');
    expect(readPendingConnections(server)).toBe(0);
    expect(onError).toHaveBeenCalledTimes(1);

    pendingVerify.resolve(false);
    await pendingVerify.promise;
    expect(readPendingConnections(server)).toBe(0);
  });

  it('keeps the reserved slot until a client that disconnects mid-verification settles', async () => {
    const pendingVerify = deferred<boolean>();
    const verifyClient = vi.fn(() => pendingVerify.promise);
    const server = track(
      new WebSocketServer({
        heartbeatInterval: 0,
        maxConnections: 1,
        verifyClient,
      }),
    );
    server.on('/', () => {});

    const first = fakeSocket();
    invokeUpgrade(server, first.socket);
    expect(readPendingConnections(server)).toBe(1);

    first.socket.emit('close');
    expect(readPendingConnections(server)).toBe(1);

    const second = fakeSocket();
    invokeUpgrade(server, second.socket);
    expect(verifyClient).toHaveBeenCalledTimes(1);
    expect(second.writes).toEqual(['HTTP/1.1 503 Service Unavailable\r\n\r\n']);
    expect(readPendingConnections(server)).toBe(1);

    pendingVerify.resolve(false);
    await pendingVerify.promise;
    await vi.waitFor(() => {
      expect(readPendingConnections(server)).toBe(0);
    });

    first.socket.emit('close');
    expect(readPendingConnections(server)).toBe(0);
  });
});

describe('Connection listener ownership after the socket closes', () => {
  it('detaches registered socket listeners when the socket closes so a later off is safe', () => {
    const socket = new NodeStyleSocket();
    const connection = new Connection(
      socket,
      { url: '/chat', headers: {} } as IncomingMessage,
      new RoomManager(100),
    );
    const handler = (): void => {};

    connection.on('message', handler);
    connection.on('ping', handler);
    expect(socket.count('message')).toBe(1);
    expect(socket.count('ping')).toBe(1);

    socket.emit('close', 1000, Buffer.from('done'));

    expect(socket.count('message')).toBe(0);
    expect(socket.count('ping')).toBe(0);
    expect(() => connection.off('message', handler)).not.toThrow();
    expect(socket.count('message')).toBe(0);
  });
});
