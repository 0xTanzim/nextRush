import { createApp } from '@nextrush/core';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nextrush/runtime/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nextrush/runtime/core')>();
  return { ...actual, resolveClientIp: vi.fn(actual.resolveClientIp) };
});

vi.mock('../context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context')>();
  return { ...actual, createNodeContext: vi.fn(actual.createNodeContext) };
});

import { resolveClientIp } from '@nextrush/runtime/core';
import { createHandler } from '../adapter';
import { createNodeContext, NodeContext } from '../context';

const SOCKET_IP = '203.0.113.7';

function makeReq(
  opts: {
    remoteAddress?: string | undefined;
    headers?: Record<string, string | string[]>;
    method?: string;
    url?: string;
  } = {}
): IncomingMessage {
  const socket = new Socket();
  const remoteAddress = 'remoteAddress' in opts ? opts.remoteAddress : SOCKET_IP;
  Object.defineProperty(socket, 'remoteAddress', {
    value: remoteAddress,
    configurable: true,
  });
  const req = new IncomingMessage(socket);
  req.method = opts.method ?? 'GET';
  req.url = opts.url ?? '/';
  req.headers = opts.headers ?? {};
  return req;
}

function makeRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  return res;
}

const resolveClientIpMock = vi.mocked(resolveClientIp);
const createNodeContextMock = vi.mocked(createNodeContext);

beforeEach(() => {
  resolveClientIpMock.mockClear();
  createNodeContextMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HP-1: ctx.ip resolution', () => {

  it('2.1 proxy false → ctx.ip equals the socket remote address', () => {
    const ctx = new NodeContext(makeReq(), makeRes(), { proxy: false });
    expect(ctx.ip).toBe(SOCKET_IP);
  });

  it('2.4 socket with no remoteAddress yields the empty string', () => {
    const ctx = new NodeContext(makeReq({ remoteAddress: undefined }), makeRes(), {
      proxy: false,
    });
    expect(ctx.ip).toBe('');
  });

  it('2.5 ctx.ip is stable and never undefined regardless of read timing', () => {
    const req = makeReq();
    const ctx = new NodeContext(req, makeRes(), { proxy: false });
    const first = ctx.ip;
    Object.defineProperty(req.socket, 'remoteAddress', { value: undefined, configurable: true });
    const second = ctx.ip;
    expect(first).toBe(SOCKET_IP);
    expect(second).toBe(SOCKET_IP);
    expect(ctx.ip).not.toBeUndefined();
  });

  it('2.6 [trim] proxy false does NOT invoke the proxy-header resolution policy', () => {
    expect(new NodeContext(makeReq(), makeRes(), { proxy: false })).toBeDefined();
    expect(resolveClientIpMock).not.toHaveBeenCalled();
  });

  it('2.7 [trim] proxy true (hop count 1) still resolves via the shared policy', () => {
    expect(
      new NodeContext(
        makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }),
        makeRes(),
        { proxy: 1 }
      )
    ).toBeDefined();
    expect(resolveClientIpMock).toHaveBeenCalledTimes(1);
  });
});

describe('HP-4: context-options object is not allocated per request', () => {
  it('3.1 [trim] many requests share one frozen options object (no per-request allocation)', async () => {
    const app = createApp({ proxy: 1 });
    const seenIps: string[] = [];
    app.use(async (ctx) => {
      seenIps.push(ctx.ip);
      ctx.json({ ok: true });
    });
    const handler = createHandler(app);

    for (let i = 0; i < 5; i++) {
      handler(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), makeRes());
    }
    await new Promise((r) => setImmediate(r));

    const optionArgs = createNodeContextMock.mock.calls.map((call) => call[2]);
    expect(optionArgs.length).toBeGreaterThanOrEqual(5);
    const [firstOptions] = optionArgs;
    expect(firstOptions).toBeDefined();
    for (const opt of optionArgs) {
      expect(opt).toBe(firstOptions);
      expect(Object.isFrozen(opt)).toBe(true);
    }
    expect(seenIps).toEqual(['9.9.9.9', '9.9.9.9', '9.9.9.9', '9.9.9.9', '9.9.9.9']);
  });
});
