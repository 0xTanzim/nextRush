import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EdgeContext, _resetEdgeWarningsForTesting, createEdgeContext, type EdgeExecutionContext } from '../context';

function createMockRequest(url: string = 'http://localhost/', init?: RequestInit): Request {
  return new Request(url, init);
}

function createMockExecutionContext(): EdgeExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  };
}

describe('EdgeContext', () => {
  let request: Request;
  let ctx: EdgeContext;

  beforeEach(() => {
    _resetEdgeWarningsForTesting();
    request = createMockRequest('http://localhost/');
    ctx = new EdgeContext(request);
  });

  describe('constructor', () => {
    it('should extract IP from cf-connecting-ip header (Cloudflare)', () => {
      request = createMockRequest('http://localhost/', {
        headers: { 'cf-connecting-ip': '192.168.1.100' },
      });
      ctx = new EdgeContext(request, undefined, 1, undefined, true, 'cloudflare-workers');

      expect(ctx.ip).toBe('192.168.1.100');
      expect(new EdgeContext(request, undefined, 1).ip).toBe('');
    });

    it('should extract IP from x-forwarded-for header', () => {
      request = createMockRequest('http://localhost/', {
        headers: { 'x-forwarded-for': '10.0.0.1, 10.0.0.2' },
      });
      ctx = new EdgeContext(request, undefined, 1);

      expect(ctx.ip).toBe('10.0.0.2');
    });

    it('ignores a client-authored x-real-ip when the hop count cannot be satisfied', () => {
      request = createMockRequest('http://localhost/', {
        headers: { 'x-real-ip': '172.16.0.1' },
      });
      ctx = new EdgeContext(request, undefined, 1);

      expect(ctx.ip).not.toBe('172.16.0.1');
    });

    it('should not trust proxy headers when proxy is false', () => {
      request = createMockRequest('http://localhost/', {
        headers: { 'x-forwarded-for': '10.0.0.1', 'cf-connecting-ip': '192.168.1.100' },
      });
      ctx = new EdgeContext(request);

      expect(ctx.ip).toBe('');
    });
  });

  describe('waitUntil()', () => {
    it('should call execution context waitUntil', () => {
      const execCtx = createMockExecutionContext();
      ctx = new EdgeContext(request, execCtx);

      const promise = Promise.resolve();
      ctx.waitUntil(promise);

      expect(execCtx.waitUntil).toHaveBeenCalledWith(promise);
    });
  });

  describe('waitUntil() dev-mode warning (P2-4)', () => {
    it('warns once via console.warn when isProduction is explicitly false and no execution context is available', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      ctx = new EdgeContext(request, undefined, false, undefined, false);

      ctx.waitUntil(Promise.resolve());
      ctx.waitUntil(Promise.resolve());

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toMatch(/\[nextrush\/edge\].*waitUntil/i);
      warnSpy.mockRestore();
    });

    it('warns only once per process across multiple development EdgeContext instances when execution context is missing', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const first = new EdgeContext(request, undefined, false, undefined, false);
      const second = new EdgeContext(request, undefined, false, undefined, false);

      first.waitUntil(Promise.resolve());
      second.waitUntil(Promise.resolve());

      expect(warnSpy).toHaveBeenCalledTimes(1);
      warnSpy.mockRestore();
    });

    it('does not warn when an execution context IS available, even outside production', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const execCtx = createMockExecutionContext();
      ctx = new EdgeContext(request, execCtx, false, undefined, false);

      ctx.waitUntil(Promise.resolve());

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('does not warn by default (isProduction defaults to true — safe/silent unless explicitly told otherwise)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      ctx = new EdgeContext(request);

      ctx.waitUntil(Promise.resolve());

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });
});

describe('createEdgeContext', () => {
  it('should pass execution context', () => {
    const request = createMockRequest();
    const execCtx = createMockExecutionContext();
    const ctx = createEdgeContext(request, execCtx);

    expect(ctx.executionContext).toBe(execCtx);
  });
});
