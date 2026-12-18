import { describe, expect, it } from 'vitest';
import { BunContext } from '../context';

function createMockRequest(url: string = 'http://localhost/', init?: RequestInit): Request {
  return new Request(url, init);
}

describe('BunContext — client IP resolution', () => {
  it('should use provided client IP', () => {
    const request = createMockRequest('http://localhost/');
    const ctx = new BunContext(request, '192.168.1.100');
    expect(ctx.ip).toBe('192.168.1.100');
  });

  it('should extract IP from x-forwarded-for header when proxy is a hop count', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-forwarded-for': '10.0.0.1, 10.0.0.2' },
    });
    const ctx = new BunContext(request, undefined, 1);

    expect(ctx.ip).toBe('10.0.0.2');
  });

  it('ignores a client-authored x-real-ip when the hop count cannot be satisfied', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-real-ip': '172.16.0.1' },
    });
    const ctx = new BunContext(request, '10.0.0.1', 1);

    expect(ctx.ip).toBe('10.0.0.1');
  });

  it('should not trust proxy headers when proxy is false', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-forwarded-for': '10.0.0.1', 'x-real-ip': '172.16.0.1' },
    });
    const ctx = new BunContext(request);

    expect(ctx.ip).toBe('');
  });
});
