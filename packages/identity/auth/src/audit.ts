import { isThenable } from '@nextrush/http-codec/thenable';
import {
  defineMiddleware,
  MIDDLEWARE_NAME_KEY,
  type DefineMiddlewareOptions,
} from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { authzAuditFailedError, authzAuditRequiredError } from './errors.js';
import type { AuthAuditEvent, AuthAuditHook, AuthAuditOptions } from './types.js';

export function tagAuthMiddleware<T extends Middleware>(
  fn: T,
  options: DefineMiddlewareOptions
): T {
  const tagged = defineMiddleware(fn, options);
  Object.defineProperty(tagged, MIDDLEWARE_NAME_KEY, {
    value: options.name,
    enumerable: false,
    configurable: true,
  });
  return tagged;
}

export function assertMandatoryAuditConfig(options: AuthAuditOptions | undefined): void {
  if (options?.mandatoryAudit === true && typeof options.onDecision !== 'function') {
    throw authzAuditRequiredError();
  }
}

function hashIdentifier(value: string): string {
  // Deterministic FNV-1a 32-bit pseudonymization for portable runtime builds.
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `redacted:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildAuditEvent(
  base: AuthAuditEvent,
  minimize: boolean
): AuthAuditEvent {
  if (!minimize) return Object.freeze(base);
  const out: {
    timestamp: number;
    stage: AuthAuditEvent['stage'];
    decision: AuthAuditEvent['decision'];
    reasonCode: string;
    reason?: string;
    httpStatus: number;
    provider?: string;
    method?: string;
    path?: string;
    principalId?: string;
    tenantId?: string;
    sessionId?: string;
    impersonatorId?: string;
    crossTenant?: boolean;
    minimized: true;
    durationMs?: number;
    metadata?: Readonly<Record<string, unknown>>;
  } = {
    timestamp: base.timestamp,
    stage: base.stage,
    decision: base.decision,
    reasonCode: base.reasonCode,
    httpStatus: base.httpStatus,
    minimized: true,
  };
  if (base.provider !== undefined) out.provider = base.provider;
  if (base.method !== undefined) out.method = base.method;
  if (base.path !== undefined) out.path = base.path;
  if (base.principalId !== undefined) out.principalId = hashIdentifier(base.principalId);
  if (base.tenantId !== undefined) out.tenantId = hashIdentifier(base.tenantId);
  if (base.sessionId !== undefined) out.sessionId = hashIdentifier(base.sessionId);
  if (base.impersonatorId !== undefined) out.impersonatorId = hashIdentifier(base.impersonatorId);
  if (base.crossTenant !== undefined) out.crossTenant = base.crossTenant;
  if (base.durationMs !== undefined) out.durationMs = base.durationMs;
  return Object.freeze(out);
}

export function emitAudit(
  hook: AuthAuditHook | undefined,
  mandatory: boolean,
  event: AuthAuditEvent,
  minimize: boolean
): void | Promise<void> {
  if (hook === undefined) {
    if (mandatory) {
      throw authzAuditRequiredError();
    }
    return undefined;
  }
  const payload = buildAuditEvent(event, minimize);
  let result: void | Promise<void>;
  try {
    result = hook(payload);
  } catch (cause) {
    if (mandatory) {
      throw authzAuditFailedError('Mandatory authorization audit hook threw', { cause });
    }
    return undefined;
  }
  if (!isThenable(result)) {
    return undefined;
  }
  return Promise.resolve(result).catch((cause: unknown) => {
    if (mandatory) {
      throw authzAuditFailedError('Mandatory authorization audit hook rejected', { cause });
    }
  });
}
