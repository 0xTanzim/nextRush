import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from '../server.js';

function createMockSocket() {
  const writes: string[] = [];
  const emitter = new EventEmitter();
  const socket = Object.assign(emitter, {
    write(chunk: string) {
      writes.push(chunk);
      return true;
    },
    destroy() {},
  }) as unknown as Socket;
  return { socket, writes };
}

function createFakeWs() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  return {
    readyState: 1,
    on(event: string, fn: (...args: unknown[]) => void) {
      handlers.set(event, fn);
    },
    send: vi.fn(),
    close: vi.fn(() => {
      handlers.get('close')?.(1000, Buffer.from(''));
    }),
    ping: vi.fn(),
    terminate: vi.fn(),
  };
}

describe('Adversarial overhaul — WebSocket CSWSH, TOCTOU maxConnections & Edge auth (AO-04)', () => {
  it('AO-04a: wildcard origin https://*.example.com rejects attacker authority/path/userinfo bypasses', () => {
    const server = new WebSocketServer({
      allowedOrigins: ['https://*.example.com'],
    });
    server.on('/ws', () => {});

    const upgradeGate = (
      server as unknown as { upgradeGate: { verifyOrigin: (req: IncomingMessage) => boolean } }
    ).upgradeGate;
    const verifyOrigin = upgradeGate.verifyOrigin.bind(upgradeGate);

    expect(verifyOrigin({ headers: { origin: 'https://app.example.com' } } as IncomingMessage)).toBe(true);
    expect(verifyOrigin({ headers: { origin: 'https://a.b.example.com' } } as IncomingMessage)).toBe(true);
    expect(verifyOrigin({ headers: { origin: 'https://evil.com/.example.com' } } as IncomingMessage)).toBe(false);
    expect(verifyOrigin({ headers: { origin: 'https://evil.com@.example.com' } } as IncomingMessage)).toBe(false);
    expect(verifyOrigin({ headers: { origin: 'https://evil.com?x=.example.com' } } as IncomingMessage)).toBe(false);
    expect(verifyOrigin({ headers: { origin: 'https://evil.com#.example.com' } } as IncomingMessage)).toBe(false);
    expect(verifyOrigin({ headers: { origin: 'https://evil.com:443/.example.com' } } as IncomingMessage)).toBe(false);
  });

  it('AO-04b: enforces maxConnections atomically across concurrent async verifyClient handshakes', async () => {
    let releaseVerify!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseVerify = resolve;
    });

    const server = new WebSocketServer({
      maxConnections: 1,
      verifyClient: async () => {
        await gate;
        return true;
      },
    });
    server.on('/ws', () => {});

    let upgraded = 0;
    (server as unknown as {
      wss: { handleUpgrade: (_req: unknown, _sock: unknown, _head: unknown, cb: (ws: unknown) => void) => void };
    }).wss = {
      handleUpgrade: (_req: unknown, _sock: unknown, _head: unknown, cb: (ws: unknown) => void) => {
        upgraded += 1;
        cb(createFakeWs());
      },
    };

    const handleUpgrade = (
      server as unknown as {
        handleUpgrade: (req: IncomingMessage, socket: Socket, head: Buffer) => void;
      }
    ).handleUpgrade.bind(server);

    const req = { url: '/ws', headers: { host: 'localhost' } } as IncomingMessage;
    const s1 = createMockSocket();
    const s2 = createMockSocket();
    const s3 = createMockSocket();

    handleUpgrade(req, s1.socket, Buffer.alloc(0));
    handleUpgrade(req, s2.socket, Buffer.alloc(0));
    handleUpgrade(req, s3.socket, Buffer.alloc(0));

    releaseVerify();
    await new Promise((r) => setTimeout(r, 20));

    expect(upgraded).toBe(1);
    expect(server.getConnectionCount()).toBe(1);
    const rejected = [s1, s2, s3].filter((s) => s.writes.some((w) => w.includes('503')));
    expect(rejected.length).toBe(2);
  });

  it('AO-04c: handleUpgradeWeb fails closed instead of silently bypassing configured verifyClient', () => {
    const verifyClient = vi.fn().mockReturnValue(false);
    const server = new WebSocketServer({
      verifyClient,
    });
    server.on('/ws', () => {});

    const prevPair = (globalThis as Record<string, unknown>).WebSocketPair;
    (globalThis as Record<string, unknown>).WebSocketPair = class FakePair {
      0 = { accept: vi.fn() };
      1 = { accept: vi.fn(), addEventListener: vi.fn(), send: vi.fn(), close: vi.fn() };
    };

    try {
      const req = new Request('https://example.com/ws');
      const res = server.handleUpgradeWeb(req);
      expect(verifyClient).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(401);

      const asyncServer = new WebSocketServer({
        verifyClient: async () => false,
      });
      asyncServer.on('/ws', () => {});
      const asyncRes = asyncServer.handleUpgradeWeb(req);
      expect(asyncRes.status).toBe(500);
    } finally {
      if (prevPair === undefined) {
        delete (globalThis as Record<string, unknown>).WebSocketPair;
      } else {
        (globalThis as Record<string, unknown>).WebSocketPair = prevPair;
      }
    }
  });
});
