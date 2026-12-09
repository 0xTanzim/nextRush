import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { vi } from 'vitest';

export function createMockResponse() {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);

  const setHeader = vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  const end = vi.spyOn(res, 'end').mockImplementation(() => res);
  const writeHead = vi.spyOn(res, 'writeHead').mockImplementation((status: number) => {
    res.statusCode = status;
    return res;
  });

  return { res, setHeader, end, writeHead };
}

export function createMockRequest(overrides: Partial<IncomingMessage> = {}): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);

  req.method = overrides.method ?? 'GET';
  req.url = overrides.url ?? '/';
  req.headers = overrides.headers ?? {};

  return req;
}
