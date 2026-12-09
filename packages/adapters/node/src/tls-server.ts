import type { Http2SecureServer, Http2Session } from 'node:http2';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

const http2SessionsByServer = new WeakMap<Server, Set<Http2Session>>();

export interface TlsConfig {
  cert: string | Buffer;
  key: string | Buffer;
  ca?: string | Buffer;
  maxSessionMemory?: number;
  maxOutstandingPings?: number;
  maxRstStreamsPerSec?: number;
}

export async function createNodeServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  tls?: TlsConfig
): Promise<Server> {
  if (!tls) {
    return createServer(handler);
  }

  const { createSecureServer } = await import('node:http2');

  const maxRst = tls.maxRstStreamsPerSec ?? 50;
  const server = createSecureServer(
    {
      cert: tls.cert,
      key: tls.key,
      ca: tls.ca,
      allowHTTP1: true,
      maxSessionMemory: tls.maxSessionMemory ?? 16,
      maxOutstandingPings: tls.maxOutstandingPings ?? 10,
    },
    handler as (...args: unknown[]) => void
  ) as unknown as Server;

  const sessions = new Set<Http2Session>();
  http2SessionsByServer.set(server, sessions);
  (server as unknown as Http2SecureServer).on('session', (session: Http2Session) => {
    sessions.add(session);
    session.once('close', () => sessions.delete(session));
    let rstWinStart = Date.now();
    let rstCount = 0;
    const countReset = (): void => {
      if (session.destroyed) return;
      const now = Date.now();
      if (now - rstWinStart >= 1_000) {
        rstWinStart = now;
        rstCount = 1;
      } else if (++rstCount > maxRst) {
        session.destroy();
      }
    };
    session.on('stream', (stream) => {
      stream.once('close', () => {
        if (stream.rstCode !== 0) countReset();
      });
    });
    session.on('frameError', countReset);
  });

  return server;
}

export function isHttp2Server(server: Server): server is Server & Http2SecureServer {
  return 'http2' in server;
}

export function safeCloseConnections(server: Server, force: boolean): void {
  const s = server as unknown as {
    closeIdleConnections?: () => void;
    closeAllConnections?: () => void;
  };
  s[force ? 'closeAllConnections' : 'closeIdleConnections']?.();
  const sessions = http2SessionsByServer.get(server);
  if (!sessions) return;
  for (const session of sessions) {
    if (force) {
      if (!session.destroyed) session.destroy();
    } else if (!session.closed && !session.destroyed) {
      session.close();
    }
  }
  if (force) sessions.clear();
}
