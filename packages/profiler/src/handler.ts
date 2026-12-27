import { NextRushError, toErrorEnvelope } from '@nextrush/errors';
import type { Context, RouteHandler } from '@nextrush/types';

import {
  ProfilerConfigError,
  type ProfileCaptureOptions,
  type ProfilerFormat,
  type ProfilerHandlerOptions,
  type ProfilerInstance,
} from './types';

function isProductionEnv(explicitEnvironment?: string): boolean {
  const env =
    explicitEnvironment ??
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NODE_ENV;
  return env !== 'development' && env !== 'test';
}

const VALID_FORMATS = new Set<ProfilerFormat>(['cpuprofile', 'summary-json', 'markdown']);

interface RawCaptureParams {
  durationMs?: unknown;
  samplingIntervalUs?: unknown;
  format?: unknown;
  topN?: unknown;
}

type ExtractParamsResult =
  | { readonly ok: true; readonly params: RawCaptureParams }
  | { readonly ok: false; readonly message: string };

async function extractRequestParams(ctx: Context): Promise<ExtractParamsResult> {
  const fromQuery: RawCaptureParams = {
    durationMs: ctx.query.durationMs,
    samplingIntervalUs: ctx.query.samplingIntervalUs,
    format: ctx.query.format,
    topN: ctx.query.topN,
  };

  if (typeof ctx.readBody !== 'function') {
    return { ok: true, params: fromQuery };
  }

  let body: unknown;
  try {
    body = await ctx.readBody();
  } catch {
    return {
      ok: false,
      message: 'Invalid JSON body',
    };
  }

  if (body === undefined) {
    return { ok: true, params: fromQuery };
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: 'Request body must be a JSON object' };
  }

  const record = body as Record<string, unknown>;
  return {
    ok: true,
    params: {
      durationMs: record.durationMs ?? fromQuery.durationMs,
      samplingIntervalUs: record.samplingIntervalUs ?? fromQuery.samplingIntervalUs,
      format: record.format ?? fromQuery.format,
      topN: record.topN ?? fromQuery.topN,
    },
  };
}

function sendAxError(
  ctx: Context,
  status: number,
  code: string,
  message: string,
  fix?: string,
  extra?: { readonly retryable?: boolean; readonly details?: Record<string, unknown> },
): void {
  const err = new NextRushError(message, {
    status,
    code,
    fix,
    retryable: extra?.retryable ?? false,
    details: extra?.details,
    expose: true,
  });
  ctx.json(toErrorEnvelope(err), status);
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
    const rawMethod = typeof ctx.method === 'string' ? ctx.method.toUpperCase() : undefined;
    if (rawMethod !== undefined && rawMethod !== 'POST') {
      const safeMethod = rawMethod.replace(/[^A-Z0-9-]/g, '').slice(0, 16);
      ctx.set('Allow', 'POST');
      sendAxError(
        ctx,
        405,
        'METHOD_NOT_ALLOWED',
        safeMethod.length > 0
          ? `Method ${safeMethod} is not allowed on the profiler endpoint.`
          : 'Method is not allowed on the profiler endpoint.',
        'Send a POST request to trigger a CPU profile capture.',
      );
      return;
    }

    if (isProd && !allowInProduction) {
      sendAxError(
        ctx,
        403,
        'DISABLED_IN_PRODUCTION',
        'Profiling is disabled in production',
        'Set allowInProduction: true and provide an authorize(ctx) guard.',
      );
      return;
    }

    if (options.authorize) {
      const allowed = await options.authorize(ctx);
      if (!allowed) {
        sendAxError(
          ctx,
          403,
          'FORBIDDEN',
          'Forbidden',
          'Provide valid credentials accepted by the profiler authorize(ctx) guard.',
        );
        return;
      }
    }

    if (inFlight) {
      sendAxError(
        ctx,
        409,
        'PROFILER_BUSY',
        'Profile capture already in progress',
        'Wait for the active profile capture to finish before retrying.',
      );
      return;
    }

    const currentTime = now();
    if (lastCompletedAt > 0 && cooldownMs > 0) {
      const elapsed = currentTime - lastCompletedAt;
      if (elapsed < cooldownMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
        ctx.set('Retry-After', String(retryAfterSeconds));
        sendAxError(
          ctx,
          429,
          'PROFILER_COOLDOWN',
          'Profiler cooldown active',
          `Wait ${String(retryAfterSeconds)}s before triggering another profile capture.`,
          { retryable: true, details: { retryAfterSeconds } },
        );
        return;
      }
    }

    inFlight = true;
    let captureStarted = false;
    try {
      const extracted = await extractRequestParams(ctx);
      if (!extracted.ok) {
        sendAxError(
          ctx,
          400,
          'INVALID_JSON_BODY',
          extracted.message,
          'Send a valid JSON object body or omit the body to use defaults.',
        );
        return;
      }
      const raw = extracted.params;

      let durationMs = 1000;
      if (raw.durationMs !== undefined) {
        const parsed = Number(raw.durationMs);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          sendAxError(
            ctx,
            400,
            'INVALID_PROFILE_PARAM',
            'Invalid durationMs parameter: must be a positive finite number.',
            'Provide a positive finite durationMs in milliseconds.',
          );
          return;
        }
        durationMs = Math.min(parsed, maxCaptureDurationMs);
      }

      let format: ProfilerFormat = 'summary-json';
      if (raw.format !== undefined) {
        if (typeof raw.format !== 'string' || !VALID_FORMATS.has(raw.format as ProfilerFormat)) {
          sendAxError(
            ctx,
            400,
            'INVALID_PROFILE_PARAM',
            'Invalid format parameter: expected "cpuprofile", "summary-json", or "markdown".',
            'Set format to one of: cpuprofile, summary-json, markdown.',
          );
          return;
        }
        format = raw.format as ProfilerFormat;
      }

      let samplingIntervalUs: number | undefined;
      if (raw.samplingIntervalUs !== undefined) {
        const parsed = Number(raw.samplingIntervalUs);
        if (!Number.isFinite(parsed) || parsed < 50) {
          sendAxError(
            ctx,
            400,
            'INVALID_PROFILE_PARAM',
            'Invalid samplingIntervalUs parameter: must be a finite number >= 50.',
            'Provide a finite samplingIntervalUs >= 50 (microseconds).',
          );
          return;
        }
        samplingIntervalUs = parsed;
      }

      let topN: number | undefined;
      if (raw.topN !== undefined) {
        const parsed = Number(raw.topN);
        if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
          sendAxError(
            ctx,
            400,
            'INVALID_PROFILE_PARAM',
            'Invalid topN parameter: must be a positive integer >= 1.',
            'Provide an integer topN >= 1.',
          );
          return;
        }
        topN = parsed;
      }

      const captureOpts: ProfileCaptureOptions = {
        durationMs,
        format,
        ...(samplingIntervalUs !== undefined ? { samplingIntervalUs } : {}),
        ...(topN !== undefined ? { topN } : {}),
      };

      const result = await profiler.capture(captureOpts);
      if (!result.supported) {
        ctx.json(result, 501);
        return;
      }
      captureStarted = true;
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
