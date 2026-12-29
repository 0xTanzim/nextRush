import type {
  PlatformId,
  ProxyTrust,
  UniversalFetchHandler,
} from '@nextrush/types';
import { assertValidMaxBodySize } from './body-transport';
import { UniversalWebContext } from './universal-context';
import { createWebRunner, type WebRunnerApp } from './web-runner';

export const DEFAULT_UNIVERSAL_TIMEOUT_MS = 24_000;

export interface UniversalFetchOptions {
  timeout?: number;
  onError?: (error: Error, ctx: UniversalWebContext) => Response | Promise<Response>;
  platform?: PlatformId;
  proxy?: ProxyTrust;
  isProduction?: boolean;
  maxBodySize?: number;
}

function buildFetchHandler(
  app: WebRunnerApp<(ctx: UniversalWebContext) => Promise<void>>,
  options: UniversalFetchOptions,
  caller: string
): UniversalFetchHandler {
  const proxy =
    options.proxy ??
    (app as { options?: { proxy?: ProxyTrust } }).options?.proxy ??
    false;
  const contextOpts = {
    proxy,
    isProduction: options.isProduction ?? (app as { isProduction?: boolean }).isProduction,
    platform: options.platform,
    maxBodySize:
      assertValidMaxBodySize(options.maxBodySize, caller) ??
      (app as { options?: { maxBodySize?: number } }).options?.maxBodySize,
  };

  return createWebRunner<UniversalWebContext, unknown>(app, {
    label: 'universal',
    timeout: options.timeout ?? DEFAULT_UNIVERSAL_TIMEOUT_MS,
    markRunning: true,
    allowSyncBoot: true,
    disposeOnClose: true,
    warnTimeout: true,
    onError: options.onError,
    makeContext: (request, envOrServerOrInfoOrCtx, executionCtx) =>
      new UniversalWebContext(request, envOrServerOrInfoOrCtx, executionCtx, contextOpts),
  });
}

export function createUniversalFetchHandler(
  app: WebRunnerApp<(ctx: UniversalWebContext) => Promise<void>>,
  options: UniversalFetchOptions = {}
): UniversalFetchHandler {
  return buildFetchHandler(app, options, 'createUniversalFetchHandler');
}

export function toFetchHandler(
  app: WebRunnerApp<(ctx: UniversalWebContext) => Promise<void>>,
  options: UniversalFetchOptions = {}
): UniversalFetchHandler {
  return buildFetchHandler(app, options, 'toFetchHandler');
}
