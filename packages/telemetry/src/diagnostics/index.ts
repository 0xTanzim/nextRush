import diagnosticsChannel from 'node:diagnostics_channel';
import type { Context } from '@nextrush/types';

import type { TelemetryObserver } from '../core/types';

export const NEXTRUSH_REQUEST_CHANNEL = 'nextrush.http.request';
export const NEXTRUSH_ROUTE_CHANNEL = 'nextrush.http.route';
export const NEXTRUSH_STAGE_CHANNEL = 'nextrush.http.stage';

export interface DiagnosticsRequestStartEvent {
  readonly ctx: Context;
  readonly startNs: number;
}

export interface DiagnosticsRequestEndEvent {
  readonly statusCode: number;
  readonly reqBytes: number;
  readonly resBytes: number;
  readonly aborted: boolean;
  readonly error?: unknown;
}

export interface DiagnosticsRouteEvent {
  readonly routeId: number;
  readonly routePattern: string;
  readonly methodId: number;
}

export interface DiagnosticsBridge {
  readonly requestChannel: diagnosticsChannel.Channel;
  readonly routeChannel: diagnosticsChannel.Channel;
  readonly stageChannel: diagnosticsChannel.Channel;
  wrapObserver(inner: TelemetryObserver): TelemetryObserver;
}

export function createDiagnosticsBridge(prefix = 'nextrush.http'): DiagnosticsBridge {
  const requestChannel = diagnosticsChannel.channel(`${prefix}.request`);
  const routeChannel = diagnosticsChannel.channel(`${prefix}.route`);
  const stageChannel = diagnosticsChannel.channel(`${prefix}.stage`);

  return {
    requestChannel,
    routeChannel,
    stageChannel,

    wrapObserver(inner: TelemetryObserver): TelemetryObserver {
      const wrapped: TelemetryObserver = {
        onRequestStart(ctx: Context, startNs: number): unknown {
          const token = inner.onRequestStart(ctx, startNs);
          if (requestChannel.hasSubscribers) {
            requestChannel.publish({ phase: 'start', ctx, startNs, token });
          }
          return token;
        },

        onRouteMatched(token: unknown, routeId: number, routePattern: string, methodId: number): void {
          inner.onRouteMatched?.(token, routeId, routePattern, methodId);
          if (routeChannel.hasSubscribers) {
            routeChannel.publish({ token, routeId, routePattern, methodId });
          }
        },

        onStageStart(token: unknown, stage, name: string, stageOptions): unknown {
          const stageToken = inner.onStageStart?.(token, stage, name, stageOptions);
          if (stageChannel.hasSubscribers) {
            stageChannel.publish({ phase: 'start', token, stage, name, stageOptions, stageToken });
          }
          return stageToken;
        },

        onStageEnd(token: unknown, stageToken: unknown, error?: unknown): void {
          inner.onStageEnd?.(token, stageToken, error);
          if (stageChannel.hasSubscribers) {
            stageChannel.publish({ phase: 'end', token, stageToken, error });
          }
        },

        onStreamFirstToken(token: unknown, ttftMs: number): void {
          inner.onStreamFirstToken?.(token, ttftMs);
        },

        onStreamTokens(token: unknown, count: number): void {
          inner.onStreamTokens?.(token, count);
        },

        onMetricRecord: inner.onMetricRecord?.bind(inner),
        ...(inner.irPass ? { irPass: inner.irPass.bind(inner) } : {}),
        ...(inner.shutdown ? { shutdown: inner.shutdown.bind(inner) } : {}),
        ...(inner.flush ? { flush: inner.flush.bind(inner) } : {}),
        ...(inner.mountEndpoints ? { mountEndpoints: inner.mountEndpoints.bind(inner) } : {}),
        ...(inner.runInContext ? { runInContext: inner.runInContext.bind(inner) } : {}),
        ...(inner.emitLog ? { emitLog: inner.emitLog.bind(inner) } : {}),
        ...(inner.onMetricSnapshot ? { onMetricSnapshot: inner.onMetricSnapshot.bind(inner) } : {}),
        ...(inner.onProfile ? { onProfile: inner.onProfile.bind(inner) } : {}),

        onRequestEnd(
          token: unknown,
          statusCode: number,
          reqBytes: number,
          resBytes: number,
          aborted: boolean,
          error?: unknown,
        ): void {
          inner.onRequestEnd(token, statusCode, reqBytes, resBytes, aborted, error);
          if (requestChannel.hasSubscribers) {
            requestChannel.publish({
              phase: 'end',
              token,
              statusCode,
              reqBytes,
              resBytes,
              aborted,
              error,
            });
          }
        },
      };
      const wrappedRec = wrapped as unknown as Record<symbol, unknown>;
      const innerRec = inner as unknown as Record<symbol, unknown>;
      for (const sym of Object.getOwnPropertySymbols(inner)) {
        wrappedRec[sym] = innerRec[sym];
      }
      return wrapped;
    },
  };
}
