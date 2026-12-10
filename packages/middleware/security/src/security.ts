import { cookies } from '@nextrush/cookies';
import { csrf, type CsrfOptions } from '@nextrush/csrf';
import { helmet } from '@nextrush/helmet';
import type { CookieMiddlewareOptions } from '@nextrush/cookies';
import type { HelmetOptions } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import type { RateLimitOptions } from '@nextrush/rate-limit';
import {
  MIDDLEWARE_META,
  RESOLVED_PROMISE,
  SECURITY_AUDIT,
  type Context,
  type Middleware,
  type Next,
  type SecurityAuditCheck,
} from '@nextrush/types';

export interface SecurityPresetOptions {
  helmet?: HelmetOptions;
  cookies?: CookieMiddlewareOptions;
  csrf: CsrfOptions;
  rateLimit?: RateLimitOptions;
}

function runLayer(mw: Middleware, ctx: Context, next: Next): Promise<void> {
  const result = mw(ctx, next);
  return result === undefined || result === RESOLVED_PROMISE ? RESOLVED_PROMISE : result;
}

export function security(options: SecurityPresetOptions): Middleware {
  const helmetMiddleware = helmet(options.helmet);
  const cookiesMiddleware = cookies(options.cookies);
  const csrfMiddleware = csrf(options.csrf);
  const rateLimitMiddleware = rateLimit(options.rateLimit);

  const securityMiddleware: Middleware = function securityCascade(
    ctx: Context,
    next: Next
  ): Promise<void> {
    let step = 0;
    const advance = (): Promise<void> => {
      const i = step++;
      if (i === 0) return runLayer(helmetMiddleware, ctx, advance);
      if (i === 1) return runLayer(cookiesMiddleware, ctx, advance);
      if (i === 2) return runLayer(rateLimitMiddleware, ctx, advance);
      if (i === 3) return runLayer(csrfMiddleware, ctx, next);
      return next();
    };
    return advance();
  };

  const csrfAudit = (csrfMiddleware as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
    SECURITY_AUDIT
  ];
  if (typeof csrfAudit === 'function') {
    Object.defineProperty(securityMiddleware, SECURITY_AUDIT, {
      value: csrfAudit,
      enumerable: false,
    });
  }

  Object.defineProperty(securityMiddleware, MIDDLEWARE_META, {
    value: { name: 'security', category: 'security' },
    enumerable: false,
  });

  return securityMiddleware;
}
