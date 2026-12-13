import type { CompiledMatcher, CompiledRouteIR } from './app-ir';
import type { Context, Middleware, RouteHandler } from './context';
import type { HttpMethod } from './http';
import type { RouteDefinition, RouteEntry } from './route-metadata';

export interface Route {
  method: HttpMethod;
  path: string;
  handler: RouteHandler;
  middleware?: Middleware[];
}

export interface RouteMatch {
  handler: RouteHandler;
  params: Record<string, string>;
  middleware: Middleware[];
  executor?: (ctx: Context) => Promise<void>;
  routeId?: number;
  routePattern?: string;
}

export interface Router {
  get(path: string, ...entries: RouteEntry[]): this;

  post(path: string, ...entries: RouteEntry[]): this;

  put(path: string, ...entries: RouteEntry[]): this;

  delete(path: string, ...entries: RouteEntry[]): this;

  patch(path: string, ...entries: RouteEntry[]): this;

  query(path: string, ...entries: RouteEntry[]): this;

  head(path: string, ...entries: RouteEntry[]): this;

  options(path: string, ...entries: RouteEntry[]): this;

  all(path: string, ...entries: RouteEntry[]): this;

  route(method: HttpMethod, path: string, ...entries: RouteEntry[]): this;

  use(middleware: Middleware): this;

  redirect(from: string, to: string, status?: 301 | 302 | 303 | 307 | 308): this;

  routes(): Middleware;

  getRoutes(): readonly RouteDefinition[];

  match(method: HttpMethod, path: string): RouteMatch | null;

  mount?(path: string | readonly string[], router: Router): this;

  seal?(): this;

  readonly isSealed?: boolean;

  compileRoutes?(): readonly CompiledRouteIR[];

  compileMatcher?(routes?: readonly CompiledRouteIR[]): CompiledMatcher;
}

export interface RouterOptions {
  prefix?: string;
  /** @default false */
  caseSensitive?: boolean;
  /** @default false */
  strict?: boolean;
  /** @default true */
  decode?: boolean;
  /** @default false */
  captureOrigins?: boolean;
}

export type RoutePattern =
  | `/${string}`
  | `${string}/:${string}`
  | `${string}/*`
  | `${string}/:${string}/*`;

/**
 * Route parameter definition
 */
export interface RouteParam {
  /** Parameter name (without colon) */
  name: string;
  optional?: boolean;
  /** Regex pattern for validation */
  pattern?: RegExp;
}
