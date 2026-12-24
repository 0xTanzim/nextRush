import { cookies } from '@nextrush/cookies';
import { csrf, type CsrfOptions } from '@nextrush/csrf';
import { helmet } from '@nextrush/helmet';
import type { CookieMiddlewareOptions } from '@nextrush/cookies';
import type { HelmetOptions } from '@nextrush/helmet';
import { rateLimit } from '@nextrush/rate-limit';
import type { RateLimitOptions } from '@nextrush/rate-limit';
import { composeSecurityAudits } from './audit.js';
import {
  SECURITY_AUDIT,
  type Context,
  type Middleware,
  type Next,
} from '@nextrush/types';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  stampMiddlewareMeta,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/shared/executor';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';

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

  const aggregatedAudit = composeSecurityAudits([
    helmetMiddleware,
    cookiesMiddleware,
    rateLimitMiddleware,
    csrfMiddleware,
  ]);
  if (aggregatedAudit !== undefined) {
    Object.defineProperty(securityMiddleware, SECURITY_AUDIT, {
      value: aggregatedAudit,
      enumerable: false,
    });
  }

  const composedEffects = (classifyStageEffects(helmetMiddleware) |
    classifyStageEffects(cookiesMiddleware) |
    classifyStageEffects(rateLimitMiddleware) |
    classifyStageEffects(csrfMiddleware));
  if (composedEffects !== 0) {
    tagStageEffects(securityMiddleware, composedEffects);
  }
  const composedCaps = [
    ...classifySecurityCapabilities(helmetMiddleware),
    ...classifySecurityCapabilities(cookiesMiddleware),
    ...classifySecurityCapabilities(rateLimitMiddleware),
    ...classifySecurityCapabilities(csrfMiddleware),
  ];
  if (composedCaps.length > 0) {
    tagSecurityCapabilities(securityMiddleware, composedCaps);
  }

  return stampMiddlewareMeta(securityMiddleware, { name: 'security', category: 'security' });
}
