import type { Application } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { monotonicNowMs as nowMs } from '@nextrush/http-codec/time';
import { SNAPSHOT_RESPONSE_HEADERS_KEY } from '@nextrush/runtime/core';
import { settleHandlerReturn } from '@nextrush/stage/exec';
import {
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  Context,
  Middleware,
  MiddlewareMeta,
  SourceOrigin,
  StageIR,
} from '@nextrush/types';
import type { TraceHop } from './types';

type AxPlanObserver = Parameters<Application['addPlanObserver']>[0];

const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'proxy-authorization']);
const SENSITIVE_HEADER_RE = /(secret|token|password|api[-_]?key|auth|cookie|session)/i;

export function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_HEADERS.has(lower) || SENSITIVE_HEADER_RE.test(lower);
}

export function redactHeaderRecord(
  headers: Readonly<Record<string, string>>,
): { redacted: Record<string, string>; secretsRedacted: boolean } {
  const redacted: Record<string, string> = Object.create(null) as Record<string, string>;
  let secretsRedacted = false;
  for (const [key, value] of Object.entries(headers)) {
    if (isSensitiveHeader(key)) {
      Object.defineProperty(redacted, key, { value: '[REDACTED]', enumerable: true, writable: true, configurable: true });
      secretsRedacted = true;
    } else {
      Object.defineProperty(redacted, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return { redacted, secretsRedacted };
}

export function redactHeaders(headers: Headers): { redacted: Record<string, string>; secretsRedacted: boolean } {
  const redacted: Record<string, string> = Object.create(null) as Record<string, string>;
  let secretsRedacted = false;
  for (const [key, value] of headers) {
    if (isSensitiveHeader(key)) {
      Object.defineProperty(redacted, key, { value: '[REDACTED]', enumerable: true, writable: true, configurable: true });
      secretsRedacted = true;
    } else {
      Object.defineProperty(redacted, key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return { redacted, secretsRedacted };
}

export interface TraceHopSink {
  onStageStart?(index: number): void;
  onStageEnd(hop: TraceHop): void;
}

export interface TracePassOptions {
  readonly showSecrets?: boolean;
}

function snapshotResponseHeaders(ctx: Context): Record<string, string> {
  const snapFn = (ctx as unknown as Partial<Record<symbol, () => Record<string, string>>>)[
    SNAPSHOT_RESPONSE_HEADERS_KEY
  ];
  if (typeof snapFn === 'function') {
    return snapFn.call(ctx);
  }
  const out = Object.create(null) as Record<string, string>;
  const rawRes = (
    ctx as unknown as { res?: { getHeaders?: () => Record<string, unknown> | null | undefined } | null }
  ).res;
  if (rawRes !== undefined && rawRes !== null && typeof rawRes.getHeaders === 'function') {
    const hdrs = rawRes.getHeaders();
    if (hdrs !== undefined && hdrs !== null && typeof hdrs === 'object') {
      for (const [k, v] of Object.entries(hdrs)) {
        if (v !== undefined) {
          out[k.toLowerCase()] = Array.isArray(v)
            ? v.map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).join(', ')
            : typeof v === 'string' || typeof v === 'number'
              ? String(v)
              : '';
        }
      }
    }
    return out;
  }
  const cold = (ctx as unknown as { _cold?: unknown[] })._cold;
  if (Array.isArray(cold)) {
    const rec = cold[5] as
      | {
          extraHeaders?: () => readonly (readonly [string, string | readonly string[]])[];
          contentType?: string | null;
        }
      | null
      | undefined;
    if (rec !== undefined && rec !== null && typeof rec.extraHeaders === 'function') {
      if (typeof rec.contentType === 'string' && rec.contentType.length > 0) {
        out['content-type'] = rec.contentType;
      }
      for (const [k, v] of rec.extraHeaders()) {
        out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      return out;
    }
    const fastHeaders = cold[13];
    if (fastHeaders instanceof Headers) {
      fastHeaders.forEach((v, k) => {
        out[k.toLowerCase()] = v;
      });
      return out;
    }
  }
  const webHeaders = (ctx as unknown as { _responseHeaders?: Headers })._responseHeaders;
  if (webHeaders instanceof Headers) {
    webHeaders.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  }
  return out;
}

function diffResponseHeaders(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
): { headersAdded: Record<string, string>; headersModified: Record<string, string> } {
  const headersAdded = Object.create(null) as Record<string, string>;
  const headersModified = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(after)) {
    const prev = Object.hasOwn(before, k) ? before[k] : undefined;
    if (prev === undefined) {
      headersAdded[k] = v;
    } else if (prev !== v) {
      headersModified[k] = v;
    }
  }
  return { headersAdded, headersModified };
}

function resolveStageLabel(
  stage: StageIR,
  route?: CompiledRouteIR
): {
  readonly name: string;
  readonly category: string;
  readonly state: 'declared' | 'unknown';
  readonly origin?: SourceOrigin;
} {
  if (stage.kind === StageKind.HANDLER) {
    if (route?.mountPrefix !== undefined && route.mountPrefix !== '/') {
      return {
        name: `router:${route.mountPrefix}`,
        category: 'routing',
        state: 'declared',
        ...(route.origin !== undefined ? { origin: route.origin } : {}),
      };
    }
    return {
      name: stage.name || 'handler',
      category: 'handler',
      state: 'declared',
      ...(route?.origin !== undefined ? { origin: route.origin } : {}),
    };
  }
  const fnCarrier = stage.fn as unknown as Partial<Record<symbol, unknown>>;
  const meta = fnCarrier[MIDDLEWARE_META] as MiddlewareMeta | undefined;
  if (meta?.name) {
    return {
      name: meta.name,
      category: meta.category ?? stage.category ?? 'custom',
      state: 'declared',
      ...(meta.origin !== undefined ? { origin: meta.origin } : {}),
    };
  }
  const named = fnCarrier[MIDDLEWARE_NAME_KEY];
  if (typeof named === 'string' && named.length > 0) {
    return {
      name: named,
      category: stage.category ?? 'custom',
      state: 'declared',
    };
  }
  if (stage.name && !stage.name.startsWith('middleware#') && stage.name !== 'mw') {
    return {
      name: stage.name,
      category: stage.category ?? 'custom',
      state: 'declared',
    };
  }
  return {
    name: 'custom/unknown',
    category: stage.category ?? 'custom',
    state: 'unknown',
  };
}

export function createAxTracePass(sink: TraceHopSink, options?: TracePassOptions): AxPlanObserver {
  registerCompiler();
  const showSecrets = options?.showSecrets === true;
  let stageCounter = 0;

  return {
    name: 'ax-trace',
    order: 200,
    observe(builder) {
      const wrappedByOrigin = new Map<number, Middleware>();
      builder.observeAllStages((inner, stage, originStageId, route) => {
        const cached = wrappedByOrigin.get(originStageId);
        if (cached !== undefined) return cached;

        const label = resolveStageLabel(stage, route);

        const tracedFn: Middleware = (ctx: Context, next?: () => Promise<void>): Promise<void> => {
          const index = stageCounter++;
          sink.onStageStart?.(index);
          const start = nowMs();
          const enteredPath = ctx.path;
          const statusBefore = ctx.status;
          const respondedBefore = ctx.responded;
          const headersBefore = snapshotResponseHeaders(ctx);
          let calledNext = false;
          let nextSettled = false;

          const wrappedNext: (() => Promise<void>) | undefined = next
            ? () => {
                calledNext = true;
                return next().then(
                  () => {
                    nextSettled = true;
                  },
                  (err: unknown) => {
                    nextSettled = true;
                    throw err;
                  }
                );
              }
            : undefined;

          const finish = (err?: unknown): void => {
            const respondedAfter = ctx.responded;
            const rawDiff = diffResponseHeaders(
              headersBefore,
              snapshotResponseHeaders(ctx)
            );
            const headersAdded = showSecrets
              ? rawDiff.headersAdded
              : redactHeaderRecord(rawDiff.headersAdded).redacted;
            const headersModified = showSecrets
              ? rawDiff.headersModified
              : redactHeaderRecord(rawDiff.headersModified).redacted;
            const hop: TraceHop = {
              index,
              name: label.name,
              stage: label.category,
              state: label.state,
              enteredPath,
              ...(ctx.path !== enteredPath ? { rewrittenPath: ctx.path } : {}),
              durationMs: Math.max(0, nowMs() - start),
              calledNext,
              responded: !respondedBefore && respondedAfter,
              threw: err !== undefined,
              statusBefore,
              statusAfter: ctx.status,
              headersAdded,
              headersModified,
              ...(label.origin !== undefined ? { origin: label.origin } : {}),
              ...(calledNext && !nextSettled ? { unawaitedNext: true } : {}),
            };
            sink.onStageEnd(hop);
          };

          const isHandlerStage = stage.kind === StageKind.HANDLER;
          try {
            const out = (inner as (c: Context, n?: () => Promise<void>) => unknown)(ctx, wrappedNext);
            if (out && typeof (out as PromiseLike<unknown>).then === 'function') {
              return Promise.resolve<unknown>(out).then(
                async (val: unknown) => {
                  if (isHandlerStage && val !== undefined && !ctx.responded) {
                    await settleHandlerReturn(ctx, val);
                  }
                  finish();
                },
                (err: unknown) => {
                  finish(err);
                  throw err;
                }
              );
            }
            if (isHandlerStage && out !== undefined && !ctx.responded) {
              const settled = settleHandlerReturn(ctx, out);
              if (settled && typeof (settled as PromiseLike<unknown>).then === 'function') {
                return Promise.resolve(settled).then(
                  () => {
                    finish();
                  },
                  (err: unknown) => {
                    finish(err);
                    throw err;
                  }
                );
              }
            }
            finish();
            return out as Promise<void>;
          } catch (err: unknown) {
            finish(err);
            throw err;
          }
        };

        wrappedByOrigin.set(originStageId, tracedFn);
        return tracedFn;
      });
    },
  };
}
