import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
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

describe('NF-2 §4.1: state is lazy — no object on a state-unread request', () => {
  it('state is a lazy accessor on the prototype, not an eager own field', () => {
    const desc =
      Object.getOwnPropertyDescriptor(NodeContext.prototype, 'state') ??
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(NodeContext.prototype), 'state');
    expect(typeof desc?.get).toBe('function');
    expect(typeof desc?.set).toBe('function');
  });

  it('does not materialize `state` as an own property until it is read', () => {
    const ctx = newCtx();
    ctx.status = 201;
    expect(ctx.params).toEqual({});
    expect(Object.prototype.hasOwnProperty.call(ctx, 'state')).toBe(false);
  });
});

describe('NF-2 §4.2: materializes on first access and is identity-stable', () => {
  it('returns a mutable object on first read', () => {
    const ctx = newCtx();
    expect(typeof ctx.state).toBe('object');
    expect(ctx.state).not.toBeNull();
  });

  it('repeated reads return the same object (ctx.state === ctx.state)', () => {
    const ctx = newCtx();
    expect(ctx.state).toBe(ctx.state);
  });

  it('gives each context its own state object (no shared instance)', () => {
    expect(newCtx().state).not.toBe(newCtx().state);
  });
});

describe('NF-2 §4.3: middleware share data through state', () => {
  it('a value written by one reader is visible to a later reader', () => {
    const ctx = newCtx();
    (ctx.state as Record<string, unknown>).user = { id: 7 };
    expect((ctx.state as Record<string, unknown>).user).toEqual({ id: 7 });
  });
});

describe('NF-2 §4.4: state is reassignable', () => {
  it('ctx.state = {...} succeeds and subsequent reads return the assigned object', () => {
    const ctx = newCtx();
    const fresh = { fresh: true };
    ctx.state = fresh;
    expect(ctx.state).toBe(fresh);
    expect((ctx.state as Record<string, unknown>).fresh).toBe(true);
  });

  it('reassignment after first materialization replaces the object', () => {
    const ctx = newCtx();
    (ctx.state as Record<string, unknown>).a = 1;
    const replacement = { b: 2 };
    ctx.state = replacement;
    expect(ctx.state).toBe(replacement);
    expect((ctx.state as Record<string, unknown>).a).toBeUndefined();
  });
});

describe('NF-2 §4.5: symbol-keyed writes land and clear through the accessor', () => {
  it('supports the write-then-clear symbol pattern createPrefixMount uses', () => {
    const ORIGINAL_PATH = Symbol.for('nextrush.originalPath');
    const ROUTE_PREFIX = Symbol.for('nextrush.routePrefix');
    const ctx = newCtx();

    (ctx.state as Record<symbol, unknown>)[ORIGINAL_PATH] = '/api/users';
    (ctx.state as Record<symbol, unknown>)[ROUTE_PREFIX] = '/api';
    expect((ctx.state as Record<symbol, unknown>)[ORIGINAL_PATH]).toBe('/api/users');
    expect((ctx.state as Record<symbol, unknown>)[ROUTE_PREFIX]).toBe('/api');

    (ctx.state as Record<symbol, unknown>)[ORIGINAL_PATH] = undefined;
    (ctx.state as Record<symbol, unknown>)[ROUTE_PREFIX] = undefined;
    expect((ctx.state as Record<symbol, unknown>)[ORIGINAL_PATH]).toBeUndefined();
    expect((ctx.state as Record<symbol, unknown>)[ROUTE_PREFIX]).toBeUndefined();

    expect(ctx.state).toBe(ctx.state);
  });
});
