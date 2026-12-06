import type { Context, RouteHandler } from '@nextrush/types';

import {
  ProfilerConfigError,
  type ProfileCaptureOptions,
  type ProfilerFormat,
  type ProfilerHandlerOptions,
  type ProfilerInstance,
} from './types';

function isProductionEnv(explicitEnvironment?: string): boolean {
  if (explicitEnvironment !== undefined) {
    return explicitEnvironment === 'production';
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.NODE_ENV === 'production';
}

const VALID_FORMATS = new Set<ProfilerFormat>(['cpuprofile', 'summary-json', 'markdown']);

interface RawCaptureParams {
  durationMs?: unknown;
  samplingIntervalUs?: unknown;
  format?: unknown;
  topN?: unknown;
}

async function extractRequestParams(ctx: Context): Promise<RawCaptureParams> {
  const fromQuery: RawCaptureParams = {
    durationMs: ctx.query.durationMs,
    samplingIntervalUs: ctx.query.samplingIntervalUs,
    format: ctx.query.format,
    topN: ctx.query.topN,
  };

  if (typeof ctx.readBody !== 'function') {
    return fromQuery;
  }

  try {
    const body = await ctx.readBody<Record<string, unknown> | undefined>();
    if (body && typeof body === 'object') {
      return {
        durationMs: body.durationMs ?? fromQuery.durationMs,
        samplingIntervalUs: body.samplingIntervalUs ?? fromQuery.samplingIntervalUs,
        format: body.format ?? fromQuery.format,
        topN: body.topN ?? fromQuery.topN,
      };
    }
  } catch {
    // Missing or empty body falls back to query parameters
  }

  return fromQuery;
}

export function createProfileHandler(
  profiler: ProfilerInstance,
  options: ProfilerHandlerOptions = {},
): RouteHandler {
  const isProd = isProductionEnv(options.environment);
  const allowInProduction = options.allowInProduction === true;
  const maxCaptureDurationMs = options.maxCaptureDurationMs ?? 30_000;
  const cooldownMs = options.cooldownMs ?? 60_000;
  const now = options.now ?? (() => Date.now());

  if (isProd && allowInProduction && typeof options.authorize !== 'function') {
    throw new ProfilerConfigError(
      'TELEMETRY_ENDPOINT_UNPROTECTED',
      'Endpoint "POST /_nextrush/profile" cannot be enabled in production without an authorize(ctx) guard.',
      'Provide { allowInProduction: true, authorize: (ctx) => ... }.',
    );
  }

  let inFlight = false;
  let lastCompletedAt = 0;

  return async (ctx: Context): Promise<void> => {
    if (isProd && !allowInProduction) {
      ctx.json(
        {
          error: 'Profiling is disabled in production',
          code: 'DISABLED_IN_PRODUCTION',
          fix: 'Set allowInProduction: true and provide an authorize(ctx) guard.',
        },
        403,
      );
      return;
    }

    if (options.authorize) {
      const allowed = await options.authorize(ctx);
      if (!allowed) {
        ctx.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
        return;
      }
    }

    if (inFlight) {
      ctx.json(
        {
          error: 'Profile capture already in progress',
          code: 'PROFILER_BUSY',
        },
        409,
      );
      return;
    }

    const currentTime = now();
    if (lastCompletedAt > 0 && cooldownMs > 0) {
      const elapsed = currentTime - lastCompletedAt;
      if (elapsed < cooldownMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
        ctx.set('Retry-After', String(retryAfterSeconds));
        ctx.json(
          {
            error: 'Profiler cooldown active',
            code: 'PROFILER_COOLDOWN',
            retryAfterSeconds,
          },
          429,
        );
        return;
      }
    }

    inFlight = true;
    let captureStarted = false;
    try {
      const raw = await extractRequestParams(ctx);
      let durationMs = 1000;
      if (raw.durationMs !== undefined) {
        const parsed = Number(raw.durationMs);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          ctx.json(
            { error: 'Invalid durationMs parameter', code: 'PROFILER_INVALID_CONFIG' },
            400,
          );
          return;
        }
        durationMs = Math.min(parsed, maxCaptureDurationMs);
      }

      const format: ProfilerFormat =
        typeof raw.format === 'string' && VALID_FORMATS.has(raw.format as ProfilerFormat)
          ? (raw.format as ProfilerFormat)
          : 'summary-json';

      const captureOpts: ProfileCaptureOptions = {
        durationMs,
        format,
        ...(raw.samplingIntervalUs !== undefined && Number.isFinite(Number(raw.samplingIntervalUs))
          ? { samplingIntervalUs: Math.max(50, Number(raw.samplingIntervalUs)) }
          : {}),
        ...(raw.topN !== undefined && Number.isFinite(Number(raw.topN))
          ? { topN: Math.max(1, Math.floor(Number(raw.topN))) }
          : {}),
      };

      captureStarted = true;
      const result = await profiler.capture(captureOpts);
      if (!result.supported) {
        ctx.json(result, 501);
        return;
      }
      if (format === 'markdown') {
        ctx.set('Content-Type', 'text/markdown; charset=utf-8');
        ctx.send(result.markdown ?? '', 200);
        return;
      }
      if (format === 'cpuprofile') {
        ctx.json(result.profile, 200);
        return;
      }
      ctx.json(result, 200);
    } finally {
      inFlight = false;
      if (captureStarted) {
        lastCompletedAt = now();
      }
    }
  };
}
