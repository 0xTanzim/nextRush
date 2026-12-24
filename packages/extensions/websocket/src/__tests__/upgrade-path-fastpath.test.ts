import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { WebSocketServer } from '../server';

interface UpgradeInternals {
  handleUpgrade: (request: IncomingMessage, socket: Socket, head: Buffer) => void;
}

function makeMockSocket() {
  return {
    write: vi.fn(),
    destroy: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as Socket & {
    write: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };
}

function upgradeWith(url: string) {
  const wss = new WebSocketServer({ allowedOrigins: ['https://example.com'] });
  wss.on('/ws', () => {});
  const internals = wss as unknown as UpgradeInternals;
  const socket = makeMockSocket();
  internals.handleUpgrade(
    { url, headers: { host: 'example.com', origin: 'https://example.com' } } as unknown as IncomingMessage,
    socket,
    Buffer.alloc(0),
  );
  return socket;
}

function statusOf(socket: ReturnType<typeof makeMockSocket>): string {
  const calls = (socket.write as unknown as { mock: { calls: unknown[][] } }).mock.calls;
  const first = calls[0]?.[0];
  return typeof first === 'string' ? first : '';
}

describe('upgrade path parsing without URL allocation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses origin-form targets without constructing a URL', () => {
    const spy = vi.spyOn(globalThis, 'URL');
    try {
      const socket = upgradeWith('/ws?token=abc#frag');
      expect(spy).not.toHaveBeenCalled();
      expect(statusOf(socket)).not.toBe('HTTP/1.1 400 Bad Request\r\n\r\n');
      expect(statusOf(socket)).not.toBe('HTTP/1.1 404 Not Found\r\n\r\n');
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    ['//evil.com/ws'],
    ['/ws\\bad'],
    ['/ws\u0000'],
    ['/ws\u007f'],
    ['\t/ws'],
    ['http://example.com/\tws'],
  ])('rejects the unsafe target %j with 400', (target) => {
    expect(statusOf(upgradeWith(target))).toBe('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  it('still resolves absolute-form targets through URL', () => {
    const socket = upgradeWith('http://example.com/ws?x=1');
    expect(statusOf(socket)).not.toBe('HTTP/1.1 400 Bad Request\r\n\r\n');
    expect(statusOf(socket)).not.toBe('HTTP/1.1 404 Not Found\r\n\r\n');
  });

  it.each([
    ['/admin/../public'],
    ['/admin/%2e%2e/public'],
    ['/admin/%2E%2E/public'],
  ])('normalizes dot-segment target %j so it cannot cross wildcard route /admin/*', (target) => {
    const wss = new WebSocketServer({ allowedOrigins: ['https://example.com'] });
    const adminHandler = vi.fn();
    wss.on('/admin/*', adminHandler);
    const internals = wss as unknown as UpgradeInternals;
    const socket = makeMockSocket();
    internals.handleUpgrade(
      { url: target, headers: { host: 'example.com', origin: 'https://example.com' } } as unknown as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );
    expect(statusOf(socket)).toBe('HTTP/1.1 404 Not Found\r\n\r\n');
    expect(adminHandler).not.toHaveBeenCalled();
  });
});
