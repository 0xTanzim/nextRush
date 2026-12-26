import {
  ROUTES_OWNER_KEY,
  ROUTES_OWNERS_KEY,
  SECURITY_AUDIT,
  SECURITY_AUDITS_KEY,
} from '@nextrush/stage-meta';
import type {
  Middleware,
  SecurityAuditCheck,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { compose } from '../middleware.js';
import { resolveMountPathEquivalence } from '@nextrush/http-codec/text';

describe('resolveMountPathEquivalence', () => {
  it('strips matching plain, encoded, Unicode, and case-insensitive mount prefixes', () => {
    expect(resolveMountPathEquivalence('/api/users', '/api', true)).toBe('/users');
    expect(resolveMountPathEquivalence('/api', '/api', true)).toBe('/');
    expect(resolveMountPathEquivalence('/API/users', '/api', false)).toBe('/users');
    expect(resolveMountPathEquivalence('/API/users', '/api', true)).toBeUndefined();
    expect(resolveMountPathEquivalence('/my%20api/items', '/my api', true)).toBe('/items');
    expect(resolveMountPathEquivalence('/my api/items', '/my%20api', true)).toBe('/items');
    expect(resolveMountPathEquivalence('/caf%C3%A9/menu', '/café', true)).toBe('/menu');
    expect(resolveMountPathEquivalence('/caf%c3%a9/menu', '/café', false)).toBe('/menu');
    expect(resolveMountPathEquivalence('/a%20b%20c/secret', '/a%20b c', true)).toBe('/secret');
    expect(resolveMountPathEquivalence('/a%20b%20c/secret', '/a%20b%20c', true)).toBe('/secret');
  });

  it('rejects partial segment prefixes, malformed percent sequences, and encoded slashes', () => {
    expect(resolveMountPathEquivalence('/apiv2/users', '/api', true)).toBeUndefined();
    expect(resolveMountPathEquivalence('/%ZZ/users', '/%ZZ', true)).toBe('/users');
    expect(resolveMountPathEquivalence('/bad%ZZ/items', '/good', true)).toBeUndefined();
    expect(resolveMountPathEquivalence('/a%2Fb/items', '/a/b', true)).toBeUndefined();
    expect(resolveMountPathEquivalence('/a%5Cb/items', '/a\\b', true)).toBeUndefined();
  });

  it('treats an unencodable unpaired-surrogate prefix as having no URI alias instead of throwing', () => {
    expect(resolveMountPathEquivalence('/health', '/\uD800', true)).toBeUndefined();
    expect(resolveMountPathEquivalence('/\uD800/ok', '/\uD800', true)).toBe('/ok');
  });
});

describe('compose owner and security audit metadata propagation', () => {
  it('propagates single and nested ROUTES_OWNER_KEY and ROUTES_OWNERS_KEY symbols', () => {
    const ownerA = { name: 'A' };
    const ownerB = { name: 'B' };
    const mwA: Middleware = async (_ctx, next) => next();
    const mwB: Middleware = async (_ctx, next) => next();
    Object.defineProperty(mwA, ROUTES_OWNER_KEY, { value: ownerA });
    Object.defineProperty(mwB, ROUTES_OWNERS_KEY, { value: [ownerB, undefined] });

    const inner = compose([mwA, mwB]);
    const outer = compose([inner]);
    const owners = (outer as unknown as Record<symbol, unknown>)[ROUTES_OWNERS_KEY];
    expect(owners).toEqual([ownerA, ownerB]);
  });

  it('propagates SECURITY_AUDIT and SECURITY_AUDITS_KEY and prioritizes throw over warn over ok', () => {
    const okCheck: SecurityAuditCheck = () => ({ level: 'ok' });
    const warnCheck: SecurityAuditCheck = () => ({ level: 'warn', message: 'first warn' });
    const warnCheck2: SecurityAuditCheck = () => ({ level: 'warn', message: 'second warn' });
    const throwCheck: SecurityAuditCheck = () => ({ level: 'throw', message: 'fatal' });

    const mwOk: Middleware = async (_ctx, next) => next();
    const mwWarn: Middleware = async (_ctx, next) => next();
    const mwThrow: Middleware = async (_ctx, next) => next();
    Object.defineProperty(mwOk, SECURITY_AUDIT, { value: okCheck });
    Object.defineProperty(mwWarn, SECURITY_AUDITS_KEY, { value: [warnCheck, warnCheck2] });
    Object.defineProperty(mwThrow, SECURITY_AUDIT, { value: throwCheck });

    const okOnly = compose([mwOk]);
    const okAudit = (okOnly as unknown as Record<symbol, SecurityAuditCheck>)[SECURITY_AUDIT];
    expect(okAudit?.()).toEqual({ level: 'ok' });

    const warnOnly = compose([mwOk, mwWarn]);
    const warnAudit = (warnOnly as unknown as Record<symbol, SecurityAuditCheck>)[SECURITY_AUDIT];
    expect(warnAudit?.()).toEqual({ level: 'warn', message: 'first warn' });

    const nestedThrow = compose([warnOnly, mwThrow]);
    const throwAudit = (nestedThrow as unknown as Record<symbol, SecurityAuditCheck>)[SECURITY_AUDIT];
    expect(throwAudit?.()).toEqual({ level: 'throw', message: 'fatal' });
  });

  it('runs each leaf security audit once across deeply nested compose() layers', () => {
    let calls = 0;
    const leaf: SecurityAuditCheck = () => {
      calls += 1;
      return { level: 'ok' };
    };
    const mw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(mw, SECURITY_AUDIT, { value: leaf });

    let wrapped: Middleware = mw;
    for (let i = 0; i < 6; i++) {
      wrapped = compose([wrapped]);
    }
    const audits = (wrapped as unknown as Record<symbol, readonly SecurityAuditCheck[]>)[
      SECURITY_AUDITS_KEY
    ];
    expect(audits).toHaveLength(1);
    const run = (wrapped as unknown as Record<symbol, SecurityAuditCheck>)[SECURITY_AUDIT];
    expect(run?.()).toEqual({ level: 'ok' });
    expect(calls).toBe(1);
  });
});
