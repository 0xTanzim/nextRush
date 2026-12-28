import type { AppSource, PlatformId, ProxyTrust } from '@nextrush/types';
import type { Context } from '@nextrush/core';
import type { VercelIncomingMessageLike, VercelServerResponseLike } from './platform-shapes';

export type { AppSource };

export interface EventMapper<Event, Result, Ctx = unknown> {
  readonly name: string;
  toRequest(event: Event, platformCtx?: Ctx): Request;
  fromResponse(response: Response, event: Event): Result | Promise<Result>;
  detect?(event: Event): boolean;
  platformSourceIp?(event: Event): string;
}

export interface ServerlessAdapterOptions<Event, Result, Ctx = unknown> {
  readonly mappers: readonly EventMapper<Event, Result, Ctx>[];
  readonly provider?: string;
  readonly timeout?: number;
  readonly waitUntilTimeout?: number;
  readonly platform?: PlatformId;
}

export type ServerlessHandler<Event, Result, Ctx = unknown> = (
  event: Event,
  platformCtx?: Ctx
) => Promise<Result>;

export interface ServerlessHandlerOptions {
  readonly timeout?: number;
  readonly waitUntilTimeout?: number;
  readonly maxBodySize?: number;
  readonly onError?: (error: Error, ctx: Context) => Response | Promise<Response>;
}

export interface VercelHandlerOptions extends ServerlessHandlerOptions {
  readonly proxy?: ProxyTrust;
  readonly platform?: PlatformId;
}

export interface VercelListenOptions {
  readonly port?: number;
  readonly host?: string;
  readonly onListen?: (info: { port: number; host?: string }) => void;
}

export type VercelWebHandler = (request: Request, ctx?: unknown) => Promise<Response>;

export interface VercelRouteHandlers {
  readonly GET: VercelWebHandler;
  readonly POST: VercelWebHandler;
  readonly PUT: VercelWebHandler;
  readonly PATCH: VercelWebHandler;
  readonly DELETE: VercelWebHandler;
  readonly HEAD: VercelWebHandler;
  readonly OPTIONS: VercelWebHandler;
}

export interface VercelHandler extends VercelRouteHandlers {
  (req: VercelIncomingMessageLike, res: VercelServerResponseLike): Promise<void>;
  (request: Request, ctx?: unknown): Promise<Response>;
  readonly fetch: VercelWebHandler;
  readonly listenIfStandalone: (options?: VercelListenOptions) => Promise<unknown>;
}

