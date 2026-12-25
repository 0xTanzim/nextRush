import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from '../server';
import { DEFAULT_WS_OPTIONS, type EdgeWebSocketLike } from '../types';
import { parseUpgradePath } from '../upgrade-gate';

let httpServer: Server | undefined;
let wss: WebSocketServer | undefined;

afterEach(async () => {
  wss?.close();
  if (httpServer) {
    const server = httpServer;
    httpServer = undefined;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  wss = undefined;
});

function rawUpgrade(port: number, headers: Record<string, string | undefined>): Promise<string> {
  const lines = [
    'GET / HTTP/1.1',
    `Host: 127.0.0.1:${port}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version: 13',
  ];
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) lines.push(`${k}: ${v}`);
  }
  const raw = lines.join('\r\n') + '\r\n\r\n';
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (line: string): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(line);
    };
    const socket: Socket = connect({ host: '127.0.0.1', port });
    const timer = setTimeout(() => finish(Buffer.concat(chunks).toString('utf8').split('\r\n')[0] ?? ''), 1000);
    socket.on('connect', () => socket.write(raw));
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      if (Buffer.concat(chunks).includes('\r\n')) {
        clearTimeout(timer);
        finish(Buffer.concat(chunks).toString('utf8').split('\r\n')[0] ?? '');
      }
    });
    socket.on('close', () => {
      clearTimeout(timer);
      finish(Buffer.concat(chunks).toString('utf8').split('\r\n')[0] ?? '');
    });
    socket.on('error', () => {
      clearTimeout(timer);
      finish('');
    });
  });
}

function makeEdgeWs(): EdgeWebSocketLike & { accepted: boolean; closed: { code?: number; reason?: string } | null } {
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

describe('canonical upgrade-gate module and fail-closed defaults', () => {
  it('enforces Origin: null, explicit wildcard *, non-integer maxPayload, and malformed URL targets', () => {
    const strictWss = new WebSocketServer();
    const nullOriginWs = makeEdgeWs();
    strictWss.handleWebSocket(
      nullOriginWs,
      new Request('https://app.example/', { headers: { origin: 'null' } }),
    );
    expect(nullOriginWs.accepted).toBe(false);
    expect(nullOriginWs.closed?.code).toBe(1008);

    const wildcardWss = new WebSocketServer({ allowedOrigins: ['*'] });
    const wildcardWs = makeEdgeWs();
    wildcardWss.handleWebSocket(
      wildcardWs,
      new Request('https://app.example/', { headers: { origin: 'https://other.example' } }),
    );
    expect(wildcardWs.accepted).toBe(true);

    expect(() => new WebSocketServer({ maxPayload: 1.5 })).toThrow(
      expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
    );
    expect(parseUpgradePath('//evil.example/ws', 'app.example')).toBeNull();
    expect(parseUpgradePath('/ws\\bad', 'app.example')).toBeNull();
    expect(parseUpgradePath('/ws\x00bad', 'app.example')).toBeNull();
  });

  it('handles capitalized headers, Fetch Request URL host fallback, default ports, and non-HTTP schemes', () => {
    const edgeWss = new WebSocketServer();

    const capCrossWs = makeEdgeWs();
    edgeWss.handleWebSocket(capCrossWs, {
      url: '/?x=1',
      headers: { Origin: 'https://evil.example', Host: 'app.example' },
    });
    expect(capCrossWs.accepted).toBe(false);
    expect(capCrossWs.closed?.code).toBe(1008);

    const capSameWs = makeEdgeWs();
    edgeWss.handleWebSocket(capSameWs, {
      url: '/',
      headers: { Origin: 'https://app.example:443', Host: 'app.example' },
    });
    expect(capSameWs.accepted).toBe(true);

    const fetchSameWs = makeEdgeWs();
    edgeWss.handleWebSocket(
      fetchSameWs,
      new Request('https://app.example/', { headers: { origin: 'https://app.example' } }),
    );
    expect(fetchSameWs.accepted).toBe(true);

    const fetchCrossWs = makeEdgeWs();
    edgeWss.handleWebSocket(
      fetchCrossWs,
      new Request('https://app.example/', { headers: { origin: 'https://evil.example' } }),
    );
    expect(fetchCrossWs.accepted).toBe(false);
    expect(fetchCrossWs.closed?.code).toBe(1008);

    const httpDefaultPortWs = makeEdgeWs();
    edgeWss.handleWebSocket(httpDefaultPortWs, {
      url: '/',
      headers: { Origin: 'http://app.example:80', Host: 'app.example' },
    });
    expect(httpDefaultPortWs.accepted).toBe(true);

    for (const schemeOrigin of ['ftp://app.example', 'ws://app.example', 'wss://app.example']) {
      const ws = makeEdgeWs();
      edgeWss.handleWebSocket(ws, {
        url: '/',
        headers: { Origin: schemeOrigin, Host: 'app.example' },
      });
      expect(ws.accepted, `origin=${schemeOrigin}`).toBe(false);
      expect(ws.closed?.code).toBe(1008);
    }
  });

  it('defaults maxPayload to 1 MiB and rejects zero, negative, NaN, and Infinity', () => {
    expect(DEFAULT_WS_OPTIONS.maxPayload).toBe(1024 * 1024);
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new WebSocketServer({ maxPayload: invalid })).toThrow(
        expect.objectContaining({ code: 'WS_INVALID_OPTIONS' }),
      );
    }
  });

  it('rejects cross-site Origin by default across Node upgrade, handleUpgradeWeb, and handleWebSocket', async () => {
    httpServer = createServer();
    wss = new WebSocketServer();
    wss.on('/', () => {});
    await wss.attach(httpServer);
    const port = await new Promise<number>((resolve) => {
      httpServer!.listen(0, '127.0.0.1', () => {
        const addr = httpServer!.address();
        resolve(typeof addr === 'object' && addr !== null ? addr.port : 0);
      });
    });

    const crossSiteLine = await rawUpgrade(port, { Origin: 'https://evil.attacker.example' });
    expect(crossSiteLine).toContain('403');

    const sameOriginLine = await rawUpgrade(port, { Origin: `http://127.0.0.1:${port}` });
    expect(sameOriginLine).toContain('101');

    const crossWebRes = wss.handleUpgradeWeb(
      new Request('https://app.example/', {
        headers: { host: 'app.example', origin: 'https://evil.attacker.example' },
      }),
    );
    expect(crossWebRes.status).toBe(403);

    const onConnection = vi.fn();
    const edgeWss = new WebSocketServer({ onConnection });
    const crossWs = makeEdgeWs();
    edgeWss.handleWebSocket(
      crossWs,
      new Request('https://app.example/', {
        headers: { host: 'app.example', origin: 'https://evil.attacker.example' },
      }),
    );
    expect(crossWs.accepted).toBe(false);
    expect(crossWs.closed?.code).toBe(1008);
    expect(onConnection).not.toHaveBeenCalled();

    const sameWs = makeEdgeWs();
    edgeWss.handleWebSocket(
      sameWs,
      new Request('https://app.example/', {
        headers: { host: 'app.example', origin: 'https://app.example' },
      }),
    );
    expect(sameWs.accepted).toBe(true);
    expect(onConnection).toHaveBeenCalledTimes(1);
  });

  it('suppresses unhandledRejection when a rejecting async verifyClient is passed to sync handleUpgradeWeb', async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const asyncRejectWss = new WebSocketServer({
        allowedOrigins: ['*'],
        verifyClient: async () => {
          throw new Error('async verify boom');
        },
      });
      const res = asyncRejectWss.handleUpgradeWeb(
        new Request('https://app.example/', { headers: { host: 'app.example' } }),
      );
      expect(res.status).toBe(500);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('recognizes callable thenables returned from verifyClient', async () => {
    const fnThenable = Object.assign(() => undefined, {
      then: (onFulfilled: (value: boolean) => unknown) => Promise.resolve(false).then(onFulfilled),
    });
    const gateWss = new WebSocketServer({
      allowedOrigins: ['*'],
      verifyClient: (() => fnThenable) as unknown as NonNullable<ConstructorParameters<typeof WebSocketServer>[0]>['verifyClient'],
    });
    const res = gateWss.handleUpgradeWeb(
      new Request('https://app.example/', { headers: { host: 'app.example' } }),
    );
    expect(res.status).toBe(500);
  });
});
