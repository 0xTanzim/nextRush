import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { CapabilityNotInitializedError } from '@nextrush/errors';
import { NodeContext } from '../context';

function createMockReq(overrides: Partial<IncomingMessage> = {}): IncomingMessage {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  req.method = overrides.method ?? 'GET';
  req.url = overrides.url ?? '/';
  req.headers = overrides.headers ?? {};
  return req;
}

function createMockRes(): ServerResponse {
  const socket = new Socket();
  const req = new IncomingMessage(socket);
  const res = new ServerResponse(req);
  vi.spyOn(res, 'setHeader').mockImplementation(() => res);
  vi.spyOn(res, 'end').mockImplementation(() => res);
  vi.spyOn(res, 'writeHead').mockImplementation(() => res);
  return res;
}

const newCtx = (): NodeContext => new NodeContext(createMockReq(), createMockRes());

describe('RFC-034: NodeContext cookie slot wiring', () => {
  it('exposes ctx.cookies as a lazy prototype getter until assigned', () => {
    const ctx = newCtx();
    expect(Object.hasOwn(ctx, 'cookies')).toBe(false);
    expect('cookies' in ctx).toBe(true);
  });

  it('operations throw the cookies diagnostic before middleware runs', () => {
    const ctx = newCtx();
    expect(() => ctx.cookies.get('a')).toThrow(CapabilityNotInitializedError);
    expect(() => ctx.cookies.set('a', 'b')).toThrow(CapabilityNotInitializedError);
    expect(() => ctx.cookies.delete('a')).toThrow(CapabilityNotInitializedError);
  });


});

describe('NodeContext headers setter (validated-header assignment parity)', () => {
  it('allows assigning transformed headers and reads them back', () => {
    const ctx = newCtx();
    const transformed = { host: 'x', 'x-added': 'yes' };
    ctx.headers = transformed;
    expect(ctx.headers).toBe(transformed);
  });
});

describe('NodeContext header reads after override assignment', () => {
  it('get() consults the override record case-insensitively with array values', () => {
    const ctx = newCtx();
    ctx.headers = { 'x-role': ['new', 'second'], 'X-Trace': 't1' };
    expect(ctx.get('x-role')).toBe('new');
    expect(ctx.get('X-ROLE')).toBe('new');
    expect(ctx.get('x-trace')).toBe('t1');
    expect(ctx.get('missing')).toBeUndefined();
  });
});

describe('NodeContext header override inherited-property safety', () => {
  it('does not read inherited properties like constructor/toString from the override record', () => {
    const ctx = newCtx();
    ctx.headers = { 'x-role': 'new' };
    expect(ctx.get('constructor')).toBeUndefined();
    expect(ctx.get('toString')).toBeUndefined();
    expect(ctx.get('hasOwnProperty')).toBeUndefined();
    expect(ctx.get('x-role')).toBe('new');
  });
});
