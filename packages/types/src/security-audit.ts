import type { Middleware } from './context';

// Symbol.for so identity holds across duplicate package instances.
export const SECURITY_AUDIT: unique symbol = Symbol.for('nextrush.security.audit');

export const ROUTES_OWNER_KEY: unique symbol = Symbol.for('nextrush.router.owner');

export const ROUTES_OWNERS_KEY: unique symbol = Symbol.for('nextrush.router.owners');

export const SECURITY_AUDITS_KEY: unique symbol = Symbol.for('nextrush.security.audits');

export type SecurityAuditVerdict =
  | { readonly level: 'ok' }
  | { readonly level: 'warn'; readonly message: string }
  | { readonly level: 'throw'; readonly message: string };

/** Pure synchronous boot-time safety check, invoked only in production. */
export type SecurityAuditCheck = () => SecurityAuditVerdict;

export interface SecurityAudited {
  readonly [SECURITY_AUDIT]: SecurityAuditCheck;
}

export type AuditableMiddleware = Middleware & Partial<SecurityAudited>;
