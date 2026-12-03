import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect as connectH2 } from 'node:http2';
import type { Server } from 'node:http';
import { connect, Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let activeServer: ServerInstance | undefined;
let tmpDir: string | undefined;

afterEach(async () => {
  if (activeServer) {
    try {
      await activeServer.close();
    } catch {
      // ignore already-closed server
    }
    activeServer = undefined;
  }
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
    tmpDir = undefined;
  }
  vi.restoreAllMocks();
});

function sendRawSocket(port: number, chunks: string[], onData?: (buf: string, sock: ReturnType<typeof connect>) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = '';
    const sock = connect({ host: '127.0.0.1', port }, () => {
      for (const c of chunks) sock.write(c);
    });
    sock.setEncoding('utf8');
    sock.on('data', (chunk: string) => {
      out += chunk;
      onData?.(out, sock);
    });
    sock.on('end', () => resolve(out));
    sock.on('close', () => resolve(out));
    sock.on('error', reject);
  });
}

describe('adapter-node protocol hardening & reusePort', () => {
  it('aligns headersTimeout >= keepAliveTimeout + 1000 and requestTimeout on HTTP/1.1 servers', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    activeServer = await serve(app, { port: 0, keepAliveTimeout: 5_000, timeout: 12_000 });
    const httpServer = activeServer.server as Server;

    expect(httpServer.keepAliveTimeout).toBe(5_000);
    expect(httpServer.headersTimeout).toBeGreaterThanOrEqual(60_000);
    expect(httpServer.headersTimeout).toBeGreaterThanOrEqual(httpServer.keepAliveTimeout + 1_000);
    expect(httpServer.requestTimeout).toBeGreaterThan(12_000);
  });

  it('rejects Expect: 100-continue with 413 early when Content-Length exceeds maxBodySize', async () => {
    const app = createApp({ router: createRouter() });
    let handlerCalled = false;
    app.post('/upload', (ctx) => {
      handlerCalled = true;
      ctx.json({ ok: true });
    });

    activeServer = await serve(app, { port: 0, maxBodySize: 100 });
    const res = await sendRawSocket(activeServer.port, [
      'POST /upload HTTP/1.1\r\nHost: localhost\r\nExpect: 100-continue\r\nContent-Length: 500\r\n\r\n',
    ]);

    expect(res).toContain('413 Payload Too Large');
    expect(res).not.toContain('100 Continue');
    expect(handlerCalled).toBe(false);
  });

  it('emits 100 Continue and dispatches Expect: 100-continue within maxBodySize', async () => {
    const app = createApp({ router: createRouter() });
    app.post('/upload', async (ctx) => {
      const text = await ctx.bodySource.text();
      ctx.json({ received: text });
    });

    activeServer = await serve(app, { port: 0, maxBodySize: 1024 });
    let bodySent = false;
    const res = await sendRawSocket(
      activeServer.port,
      ['POST /upload HTTP/1.1\r\nHost: localhost\r\nExpect: 100-continue\r\nContent-Length: 5\r\nConnection: close\r\n\r\n'],
      (acc, sock) => {
        if (!bodySent && acc.includes('100 Continue')) {
          bodySent = true;
          sock.write('hello');
        }
      }
    );

    expect(res).toContain('100 Continue');
    expect(res).toContain('200 OK');
    expect(res).toContain('{"received":"hello"}');
  });

  it('passes reusePort: true inside options object to net.Server#listen when enabled', async () => {
    const listenSpy = vi.spyOn(NetServer.prototype, 'listen');
    const app = createApp({ router: createRouter() });
    app.get('/', (ctx) => ctx.json({ ok: true }));

    try {
      activeServer = await serve(app, { port: 0, reusePort: true });
    } catch {
      // Some kernels/sandboxes reject SO_REUSEPORT; verify call shape either way.
    }

    expect(listenSpy).toHaveBeenCalledTimes(1);
    const firstArg = listenSpy.mock.calls[0]?.[0] as { reusePort?: boolean; backlog?: number };
    expect(firstArg).toMatchObject({ reusePort: true, backlog: 1024 });
  });

  it('destroys abusive HTTP/2 sessions exceeding RST_STREAM rate limit while keeping good sessions healthy', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nextrush-h2-rst-'));
    const certPath = join(tmpDir, 'cert.pem');
    const keyPath = join(tmpDir, 'key.pem');
    execSync(
      `openssl req -x509 -newkey rsa:2048 -keyout ${keyPath} -out ${certPath} -days 1 -nodes -subj "/CN=localhost"`,
      { stdio: 'pipe' }
    );

    const app = createApp({ router: createRouter() });
    app.get('/slow', async (ctx) => {
      await new Promise((r) => setTimeout(r, 80));
      if (!ctx.responded) ctx.json({ ok: true });
    });
    app.get('/ping', (ctx) => ctx.json({ pong: true }));

    activeServer = await serve(app, {
      port: 0,
      shutdownTimeout: 250,
      tls: {
        cert: readFileSync(certPath),
        key: readFileSync(keyPath),
        maxSessionMemory: 16,
        maxOutstandingPings: 10,
        maxRstStreamsPerSec: 12,
      },
    });

    const url = `https://127.0.0.1:${activeServer.port}`;
    const abusive = connectH2(url, { rejectUnauthorized: false });
    const sessionClosed = new Promise<void>((resolve) => {
      abusive.once('close', () => resolve());
      abusive.once('error', () => resolve());
    });

    for (let i = 0; i < 25; i++) {
      if (abusive.closed || abusive.destroyed) break;
      const req = abusive.request({ ':path': '/slow', ':method': 'GET' });
      req.on('error', () => {});
      req.end();
      req.close(8); // NGHTTP2_CANCEL (RST_STREAM)
    }

    await sessionClosed;
    expect(abusive.closed || abusive.destroyed).toBe(true);

    // Clean session continues serving normally
    const healthy = connectH2(url, { rejectUnauthorized: false });
    const status = await new Promise<number>((resolve, reject) => {
      let code = 0;
      const req = healthy.request({ ':path': '/ping', ':method': 'GET' });
      req.on('response', (headers) => {
        code = Number(headers[':status']);
      });
      req.on('end', () => resolve(code));
      req.on('error', reject);
      req.resume();
      req.end();
    });
    healthy.destroy();
    expect(status).toBe(200);
  }, 15_000);
});
