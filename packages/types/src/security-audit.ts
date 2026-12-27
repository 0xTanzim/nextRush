import type { Middleware } from './context';

export declare const SECURITY_AUDIT: unique symbol;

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
