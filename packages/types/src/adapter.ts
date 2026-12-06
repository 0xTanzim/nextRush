import type { FetchContext } from './adapter-context';
import type { Logger } from './logger';

export interface ServerAddress {
  readonly port: number;
  readonly host: string;
  /** @deprecated Use {@link ServerAddress.host}. */
  readonly hostname?: string;
}

export interface HandlerOptions {
  logger?: Logger;
  timeout?: number;
}

export interface FetchHandlerOptions {
  timeout?: number;
  onError?: (error: Error, ctx: FetchContext) => Response | Promise<Response>;
}

export interface ServerHandle {
  address(): ServerAddress;
  close(): Promise<void>;
}

export type FetchHandler<Exec = unknown> = (
  request: Request,
  executionContext?: Exec
) => Response | Promise<Response>;

export type UniversalFetchHandler = (
  request: Request,
  envOrServerOrInfoOrCtx?: unknown,
  executionCtx?: unknown
) => Response | Promise<Response>;

export type AppSource<TApp = unknown> = TApp | (() => TApp | Promise<TApp>);

export interface ServerAdapter<
  App = unknown,
  Opts = unknown,
  Instance extends ServerHandle = ServerHandle,
> {
  serve(app: App, options?: Opts): Promise<Instance>;
  createHandler(app: App, options?: HandlerOptions): unknown;
}

export interface FetchAdapter<App = unknown, Exec = unknown> {
  createFetchHandler(app: App, options?: FetchHandlerOptions): FetchHandler<Exec>;
}
