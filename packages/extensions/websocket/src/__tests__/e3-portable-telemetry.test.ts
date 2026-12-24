import { NextRushError } from '@nextrush/errors';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { createWebSocketExtension } from '../index';
import { MaxRoomsExceededError, RoomManager } from '../room-manager';
import { WebSocketServer } from '../server';
import { validateRoomName } from '../types';

function makeMockSocket() {
  return {
    write: vi.fn(),
    destroy: vi.fn(),
  } as unknown as Socket & { write: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
}

function makeEdgeWebSocketPair() {
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
  const sent: Array<string | ArrayBuffer | ArrayBufferView> = [];
  let accepted = false;
  let closed = false;
  const ws = {
    readyState: 1,
    accept() {
      accepted = true;
    },
    send(data: string | ArrayBuffer | ArrayBufferView) {
      sent.push(data);
    },
    close() {
      closed = true;
      ws.readyState = 3;
      const set = listeners.get('close');
      if (set) {
        for (const fn of set) fn({ code: 1000, reason: 'closed' });
      }
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (ev: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchMessage(data: string | Uint8Array) {
      const set = listeners.get('message');
      if (set) {
        for (const fn of set) fn({ data });
      }
    },
    get accepted() {
      return accepted;
    },
    get closed() {
      return closed;
    },
    sent,
  };
  return ws;
}

describe('E3 @nextrush/websocket portability, telemetry, and error containment', () => {
  it('guards malformed upgrade URLs with 400 Bad Request instead of throwing', () => {
    const wss = new WebSocketServer();
    const socket = makeMockSocket();
    const req = {
      url: 'http://[::1',
      headers: { host: 'bad host:abc' },
    } as unknown as IncomingMessage;

    expect(() =>
      (wss as unknown as { handleUpgrade: (r: IncomingMessage, s: Socket, h: Buffer) => void }).handleUpgrade(
        req,
        socket,
        Buffer.alloc(0),
      ),
    ).not.toThrow();

    expect(socket.write).toHaveBeenCalledWith('HTTP/1.1 400 Bad Request\r\n\r\n');
    expect(socket.destroy).toHaveBeenCalledTimes(1);
  });

  it('surfaces rejected async message handlers, broadcast errors, and json errors via onError', async () => {
    const onError = vi.fn();
    const wss = new WebSocketServer({ onError });

    const asyncBoom = new Error('async message handler failed');
    wss.on('/chat', (conn) => {
      conn.on('message', async () => {
        await Promise.resolve();
        throw asyncBoom;
      });
    });

    const edgeWs = makeEdgeWebSocketPair();
    const req = new Request('https://example.com/chat', {
      headers: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
    });

    wss.handleWebSocket(edgeWs, req);
    expect(edgeWs.accepted).toBe(true);

    edgeWs.dispatchMessage('hello');
    await new Promise((r) => setTimeout(r, 20));
    expect(onError).toHaveBeenCalledWith(expect.anything(), asyncBoom);

    onError.mockClear();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    wss.broadcastJson(circular);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('extracts inbound W3C traceparent and emits upgrade + per-message spans per app.capabilities while ignoring globalThis', async () => {
    const traceCallsA: Array<{ name: string; kind?: string; attrs?: Record<string, unknown> }> = [];
    const traceCallsGlobal: Array<{ name: string }> = [];
    const g = globalThis as unknown as Record<symbol, unknown>;
    const prev = g[Symbol.for('nr.observeHandle')];
    g[Symbol.for('nr.observeHandle')] = {
      trace<T>(name: string, fn: (span: unknown) => T): T {
        traceCallsGlobal.push({ name });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    };

    const storeA = new Map<symbol | string, unknown>();
    storeA.set(Symbol.for('nr.observeHandle'), {
      trace<T>(
        name: string,
        fn: (span: unknown) => T,
        opts?: { kind?: string; attributes?: Record<string, unknown> },
      ): T {
        traceCallsA.push({ name, kind: opts?.kind, attrs: opts?.attributes });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    });
    const appA = { capabilities: { get: <T>(k: symbol | string) => storeA.get(k) as T | undefined } };
    const appB = { capabilities: { get: () => undefined } };

    try {
      const wssA = new WebSocketServer({ app: appA });
      wssA.on('/ws', (conn) => {
        conn.on('message', (msg) => {
          conn.send(`echo:${String(msg)}`);
        });
      });
      const wssB = new WebSocketServer({ app: appB });
      wssB.on('/ws', (conn) => {
        conn.on('message', (msg) => {
          conn.send(`isolated:${String(msg)}`);
        });
      });

      const edgeWsA = makeEdgeWebSocketPair();
      const req = new Request('https://example.com/ws', {
        headers: {
          traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        },
      });

      wssA.handleWebSocket(edgeWsA, req);
      edgeWsA.dispatchMessage('ping');

      const edgeWsB = makeEdgeWebSocketPair();
      wssB.handleWebSocket(edgeWsB, req);
      edgeWsB.dispatchMessage('pong');
      await new Promise((r) => setTimeout(r, 10));

      expect(edgeWsA.sent).toEqual(['echo:ping']);
      expect(edgeWsB.sent).toEqual(['isolated:pong']);
      expect(traceCallsGlobal).toHaveLength(0);
      expect(
        traceCallsA.some(
          (c) =>
            c.name === 'ws.connect' &&
            c.attrs?.['trace.parent_id'] === '4bf92f3577b34da6a3ce929d0e0e4736',
        ),
      ).toBe(true);
      expect(traceCallsA.some((c) => c.name === 'ws.message')).toBe(true);
    } finally {
      if (prev === undefined) delete g[Symbol.for('nr.observeHandle')];
      else g[Symbol.for('nr.observeHandle')] = prev;
    }
  });

  it('aligns MaxRoomsExceededError and validateRoomName with NextRushError AX codes', () => {
    const maxErr = new MaxRoomsExceededError(5);
    expect(maxErr).toBeInstanceOf(NextRushError);
    expect(maxErr.code).toBe('WS_MAX_ROOMS_EXCEEDED');
    expect(maxErr.fix).toBeTruthy();

    let roomErr: (Error & { code?: string; fix?: string }) | undefined;
    try {
      validateRoomName('');
    } catch (e) {
      roomErr = e as Error & { code?: string; fix?: string };
    }
    expect(roomErr).toBeInstanceOf(TypeError);
    expect(roomErr?.code).toBe('WS_INVALID_ROOM_NAME');
    expect(roomErr?.fix).toBeTruthy();

    const rmError = vi.fn();
    const rm = new RoomManager(10, rmError);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    rm.broadcastJson('room-1', circular);
    expect(rmError).toHaveBeenCalledTimes(1);
  });

  it('binds ctx.app capabilities in createWebSocketExtension().setup(ctx), isolates apps, and clears on destroy()', async () => {
    const traceCallsA: string[] = [];
    const traceCallsB: string[] = [];

    const makeApp = (calls: string[]) => {
      const store = new Map<symbol | string, unknown>();
      store.set(Symbol.for('nr.observeHandle'), {
        trace<T>(name: string, fn: (span: unknown) => T): T {
          calls.push(name);
          return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
        },
      });
      return {
        capabilities: { get: <T>(k: symbol | string) => store.get(k) as T | undefined },
      };
    };

    const decoratedA: Record<string, unknown> = {};
    const decoratedB: Record<string, unknown> = {};
    const extA = createWebSocketExtension();
    const extB = createWebSocketExtension();

    await extA.setup({
      app: makeApp(traceCallsA) as never,
      logger: console as never,
      env: 'test',
      name: 'websocket',
      decorate(name, value) {
        decoratedA[name] = value;
      },
    });
    await extB.setup({
      app: makeApp(traceCallsB) as never,
      logger: console as never,
      env: 'test',
      name: 'websocket',
      decorate(name, value) {
        decoratedB[name] = value;
      },
    });

    const wssA = decoratedA.wss as WebSocketServer;
    const wssB = decoratedB.wss as WebSocketServer;
    wssA.on('/ws', (conn) => {
      conn.on('message', () => undefined);
    });
    wssB.on('/ws', (conn) => {
      conn.on('message', () => undefined);
    });

    const wsA = makeEdgeWebSocketPair();
    const wsB = makeEdgeWebSocketPair();
    wssA.handleWebSocket(wsA, new Request('https://example.com/ws'));
    wsA.dispatchMessage('a');
    wssB.handleWebSocket(wsB, new Request('https://example.com/ws'));
    wsB.dispatchMessage('b');

    expect(traceCallsA).toEqual(['ws.connect', 'ws.message']);
    expect(traceCallsB).toEqual(['ws.connect', 'ws.message']);

    await extA.destroy?.();
    const wsAAfter = makeEdgeWebSocketPair();
    wssA.handleWebSocket(wsAAfter, new Request('https://example.com/ws'));
    expect(traceCallsA).toEqual(['ws.connect', 'ws.message']);
    expect(traceCallsB).toEqual(['ws.connect', 'ws.message']);
  });
});
