import { EmptyBodySource as RuntimeEmptyBodySource } from '@nextrush/runtime/core';
import { describe, expect, it } from 'vitest';
import { EmptyBodySource } from '../index';
import { createBunContext } from '../context';

describe('F-04a — shared WebBodySource reuse', () => {
  it('EmptyBodySource is the shared runtime EmptyBodySource', () => {
    expect(EmptyBodySource).toBe(RuntimeEmptyBodySource);
  });
});

describe('RFC-043 — the Bun context reads provable-length bodies natively', () => {
  it('reads a body carrying Content-Length and caches the result', async () => {
    const payload = '{"hello":"bun"}';
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
      body: payload,
    });

    const ctx = createBunContext(request);
    const first = await ctx.bodySource.buffer();
    const second = await ctx.bodySource.buffer();

    expect(new TextDecoder().decode(first)).toBe(payload);
    expect(second).toBe(first);
  });

  it('reads a body without Content-Length through the incremental reader', async () => {
    const request = new Request('http://localhost/echo', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'chunked-style',
    });

    const ctx = createBunContext(request);
    await expect(ctx.bodySource.text()).resolves.toBe('chunked-style');
  });
});
