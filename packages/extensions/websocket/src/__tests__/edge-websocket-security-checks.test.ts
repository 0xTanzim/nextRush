import { describe, expect, it, vi } from 'vitest';
import { createWebSocket } from '../index';
import type { EdgeWebSocketLike } from '../types';

function makeMockEdgeWs(): EdgeWebSocketLike & { accepted: boolean; closed: { code?: number; reason?: string } | null } {
  const ws = {
    readyState: 1,
    accepted: false,
    closed: null as { code?: number; reason?: string } | null,
    accept() {
      ws.accepted = true;
    },
    send() {},
    close(code?: number, reason?: string) {
      ws.closed = { code, reason };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  return ws;
}

describe('WebSocketServer.handleWebSocket enforces upgrade security checks (NR-RT-012)', () => {
  it('denies disallowed Origin without accepting or invoking onConnection', () => {
    const onConnection = vi.fn();
    const wss = createWebSocket({
      path: '/chat',
      allowedOrigins: ['https://trusted.example'],
      onConnection,
    });
    const ws = makeMockEdgeWs();
    const req = new Request('https://app.example/chat', {
      headers: { origin: 'https://evil.example' },
    });

    wss.handleWebSocket(ws, req);

    expect(ws.accepted).toBe(false);
    expect(onConnection).not.toHaveBeenCalled();
    expect(ws.closed).not.toBeNull();
  });

  it('denies unmatched path without accepting or invoking onConnection', () => {
    const onConnection = vi.fn();
    const wss = createWebSocket({
      path: '/chat',
      allowedOrigins: ['https://trusted.example'],
      onConnection,
    });
    const ws = makeMockEdgeWs();
    const req = new Request('https://app.example/admin-secret', {
      headers: { origin: 'https://trusted.example' },
    });

    wss.handleWebSocket(ws, req);

    expect(ws.accepted).toBe(false);
    expect(onConnection).not.toHaveBeenCalled();
  });

  it('denies when sync verifyClient returns false', () => {
    const onConnection = vi.fn();
    const wss = createWebSocket({
      path: '/chat',
      allowedOrigins: ['https://trusted.example'],
      verifyClient: () => false,
      onConnection,
    });
    const ws = makeMockEdgeWs();
    const req = new Request('https://app.example/chat', {
      headers: { origin: 'https://trusted.example' },
    });

    wss.handleWebSocket(ws, req);

    expect(ws.accepted).toBe(false);
    expect(onConnection).not.toHaveBeenCalled();
  });

  it('denies when maxConnections is reached', () => {
    const onConnection = vi.fn();
    const wss = createWebSocket({
      path: '/chat',
      allowedOrigins: ['https://trusted.example'],
      maxConnections: 1,
      onConnection,
    });
    const ws1 = makeMockEdgeWs();
    const ws2 = makeMockEdgeWs();
    const req = new Request('https://app.example/chat', {
      headers: { origin: 'https://trusted.example' },
    });

    wss.handleWebSocket(ws1, req);
    expect(ws1.accepted).toBe(true);
    expect(onConnection).toHaveBeenCalledTimes(1);

    wss.handleWebSocket(ws2, req);
    expect(ws2.accepted).toBe(false);
    expect(onConnection).toHaveBeenCalledTimes(1);
  });

  it('accepts and invokes onConnection when path, origin, maxConnections, and verifyClient all pass', () => {
    const onConnection = vi.fn();
    const wss = createWebSocket({
      path: '/chat',
      allowedOrigins: ['https://trusted.example'],
      verifyClient: () => true,
      onConnection,
    });
    const ws = makeMockEdgeWs();
    const req = new Request('https://app.example/chat', {
      headers: { origin: 'https://trusted.example' },
    });

    wss.handleWebSocket(ws, req);

    expect(ws.accepted).toBe(true);
    expect(onConnection).toHaveBeenCalledTimes(1);
  });
});
