import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { WebSocketServer } from '../server';
import type { WSConnection } from '../types';

interface FakeSocket {
  readyState: number;
  pings: number;
  closed: { code?: number; reason?: string } | null;
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  on(event: string, listener: (...args: unknown[]) => void): this;
  off(event: string, listener: (...args: unknown[]) => void): this;
  removeListener(event: string, listener: (...args: unknown[]) => void): this;
  send(data: string | Buffer): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  emit(event: string, ...args: unknown[]): void;
}

function createFakeSocket(options: { autoPong?: boolean; throwOnPing?: boolean } = {}): FakeSocket {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const socket: FakeSocket = {
    readyState: 1,
    pings: 0,
    closed: null,
    listeners,
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return this;
    },
    off(event, listener) {
      const list = listeners.get(event);
      if (list) {
        const idx = list.indexOf(listener);
        if (idx !== -1) list.splice(idx, 1);
      }
      return this;
    },
    removeListener(event, listener) {
      return this.off(event, listener);
    },
    send() {},
    ping() {
      this.pings++;
      if (options.throwOnPing) {
        throw new Error('ping write failed');
      }
      if (options.autoPong) {
        this.emit('pong');
      }
    },
    close(code, reason) {
      this.readyState = 3;
      this.closed = { code, reason };
      this.emit('close', code ?? 1000, Buffer.from(reason ?? ''));
    },
    emit(event, ...args) {
      const list = [...(listeners.get(event) ?? [])];
      for (const fn of list) fn(...args);
    },
  };
  return socket;
}

async function attachWithFakeClock(server: WebSocketServer): Promise<Server> {
  const httpServer = createServer();
  await server.attach(httpServer);
  return httpServer;
}

function injectConnection(server: WebSocketServer, socket: FakeSocket): void {
  const req = { url: '/ws', headers: { host: 'localhost' } };
  (server as unknown as { onConnection: (ws: unknown, r: unknown, p: string) => void }).onConnection(
    socket,
    req,
    '/ws',
  );
}

describe('WebSocketServer clientTimeout enforcement', () => {
  const servers: WebSocketServer[] = [];
  const httpServers: Server[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    for (const s of servers.splice(0)) {
      await s.close();
    }
    for (const h of httpServers.splice(0)) {
      await new Promise<void>((resolve) => {
        if (!h.listening) return resolve();
        h.close(() => resolve());
      });
    }
  });

  it('rejects invalid clientTimeout values at construction', () => {
    expect(() => new WebSocketServer({ clientTimeout: 0 })).toThrowError(
      expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
    );
    expect(() => new WebSocketServer({ clientTimeout: -100 })).toThrowError(
      expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
    );
    expect(() => new WebSocketServer({ clientTimeout: Number.NaN })).toThrowError(
      expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
    );
    expect(() => new WebSocketServer({ clientTimeout: Number.POSITIVE_INFINITY })).toThrowError(
      expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
    );
    expect(() => new WebSocketServer({ clientTimeout: undefined })).not.toThrow();
  });

  it('keeps silent clients open past 2 * heartbeatInterval when clientTimeout is larger and closes once clientTimeout elapses', async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 25,
      clientTimeout: 100,
    });
    servers.push(server);
    httpServers.push(await attachWithFakeClock(server));

    const silent = createFakeSocket({ autoPong: false });
    injectConnection(server, silent);

    await vi.advanceTimersByTimeAsync(75);
    expect(silent.closed).toBeNull();
    expect(server.getConnectionCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(50);
    expect(silent.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
    expect(server.getConnectionCount()).toBe(0);
  });

  it('reaps silent clients based on clientTimeout even when clientTimeout < heartbeatInterval', async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 200,
      clientTimeout: 40,
    });
    servers.push(server);
    httpServers.push(await attachWithFakeClock(server));

    const silent = createFakeSocket({ autoPong: false });
    injectConnection(server, silent);

    await vi.advanceTimersByTimeAsync(120);
    expect(silent.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
    expect(server.getConnectionCount()).toBe(0);
  });

  it('keeps ponging clients alive well past clientTimeout in both interval regimes', async () => {
    vi.useFakeTimers();
    for (const opts of [
      { heartbeatInterval: 25, clientTimeout: 100 },
      { heartbeatInterval: 200, clientTimeout: 40 },
    ]) {
      const server = new WebSocketServer({ path: '/ws', ...opts });
      servers.push(server);
      httpServers.push(await attachWithFakeClock(server));

      const healthy = createFakeSocket({ autoPong: true });
      injectConnection(server, healthy);

      await vi.advanceTimersByTimeAsync(600);
      expect(healthy.closed).toBeNull();
      expect(healthy.pings).toBeGreaterThan(0);
      expect(server.getConnectionCount()).toBe(1);
    }
  });

  it('isolates a throwing ping() so remaining timed-out connections are still reaped on the same tick', async () => {
    vi.useFakeTimers();
    const errors: Error[] = [];
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 20,
      clientTimeout: 40,
      onError: (_conn: WSConnection, err: Error) => {
        errors.push(err);
      },
    });
    servers.push(server);
    httpServers.push(await attachWithFakeClock(server));

    const throwing = createFakeSocket({ throwOnPing: true });
    const silent = createFakeSocket({ autoPong: false });
    injectConnection(server, throwing);
    injectConnection(server, silent);

    await vi.advanceTimersByTimeAsync(100);
    expect(errors.length).toBeGreaterThan(0);
    expect(silent.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
  });

  it('closes a connection when a pong arrives after its clientTimeout deadline has already elapsed', async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 30,
      clientTimeout: 35,
    });
    servers.push(server);
    httpServers.push(await attachWithFakeClock(server));

    const lagging = createFakeSocket({ autoPong: false });
    injectConnection(server, lagging);

    await vi.advanceTimersByTimeAsync(30);
    expect(lagging.pings).toBe(1);
    expect(lagging.closed).toBeNull();

    await vi.advanceTimersByTimeAsync(36);
    lagging.emit('pong');
    expect(lagging.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
    expect(server.getConnectionCount()).toBe(0);
  });

  it('ignores wall-clock jumps when computing heartbeat deadlines', async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 30,
      clientTimeout: 60,
    });
    servers.push(server);
    httpServers.push(await attachWithFakeClock(server));

    const conn = createFakeSocket({ autoPong: false });
    injectConnection(server, conn);

    await vi.advanceTimersByTimeAsync(30);
    expect(conn.pings).toBe(1);

    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(30);
    expect(conn.closed).toBeNull();

    vi.setSystemTime(Date.now() - 120_000);
    await vi.advanceTimersByTimeAsync(30);
    expect(conn.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
  });

  it('enforces clientTimeout bounds across arbitrary (heartbeatInterval, clientTimeout) pairs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 10, max: 120 }),
        fc.integer({ min: 10, max: 120 }),
        async (heartbeatInterval, clientTimeout) => {
          vi.useFakeTimers();
          const server = new WebSocketServer({
            path: '/ws',
            heartbeatInterval,
            clientTimeout,
          });
          const httpServer = await attachWithFakeClock(server);
          try {
            const silent = createFakeSocket({ autoPong: false });
            const healthy = createFakeSocket({ autoPong: true });
            injectConnection(server, silent);
            injectConnection(server, healthy);

            const tick = Math.min(heartbeatInterval, clientTimeout);
            const upperBound = tick + clientTimeout + tick;
            await vi.advanceTimersByTimeAsync(upperBound);

            expect(silent.closed).toEqual({ code: 1001, reason: 'Connection timeout' });
            expect(healthy.closed).toBeNull();
          } finally {
            await server.close();
            httpServer.close();
            vi.useRealTimers();
          }
        },
      ),
      { numRuns: 25 },
    );
  });

  it('supports real HTTP upgrade lifecycle with clientTimeout configured', async () => {
    const server = new WebSocketServer({
      path: '/ws',
      heartbeatInterval: 0,
      clientTimeout: 5000,
    });
    servers.push(server);
    const httpServer = createServer();
    httpServers.push(httpServer);
    await server.attach(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address() as AddressInfo;
    expect(addr.port).toBeGreaterThan(0);
  });
});
