import { NextRushError } from '@nextrush/errors';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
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

  it('extracts inbound W3C traceparent and emits upgrade + per-message spans when telemetry is active', async () => {
    const traceCalls: Array<{ name: string; kind?: string; attrs?: Record<string, unknown> }> = [];
    const g = globalThis as unknown as Record<symbol, unknown>;
    const prev = g[Symbol.for('nr.observeHandle')];
    g[Symbol.for('nr.observeHandle')] = {
      trace<T>(
        name: string,
        fn: (span: unknown) => T,
        opts?: { kind?: string; attributes?: Record<string, unknown> },
      ): T {
        traceCalls.push({ name, kind: opts?.kind, attrs: opts?.attributes });
        return fn({ setAttribute: vi.fn(), setStatus: vi.fn() });
      },
    };

    try {
      const wss = new WebSocketServer();
      wss.on('/ws', (conn) => {
        conn.on('message', (msg) => {
          conn.send(`echo:${String(msg)}`);
        });
      });

      const edgeWs = makeEdgeWebSocketPair();
      const req = new Request('https://example.com/ws', {
        headers: {
          traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        },
      });

      wss.handleWebSocket(edgeWs, req);
      edgeWs.dispatchMessage('ping');
      await new Promise((r) => setTimeout(r, 10));

      expect(edgeWs.sent).toEqual(['echo:ping']);
      expect(
        traceCalls.some(
          (c) =>
            c.name === 'ws.connect' &&
            c.attrs?.['trace.parent_id'] === '4bf92f3577b34da6a3ce929d0e0e4736',
        ),
      ).toBe(true);
      expect(traceCalls.some((c) => c.name === 'ws.message')).toBe(true);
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
});
