import { HTTP_METHODS, type HttpMethod, type Middleware, type RouteEntry, type RouteHandler } from '@nextrush/types';
import { RouterError } from './errors';
import { type RedirectStatus } from './redirect';
import { registerRedirect } from './registration';

export abstract class RoutableBase {
  protected abstract _verbRoute(method: HttpMethod, path: string, entries: RouteEntry[]): this;

  get(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('GET', path, entries);
  }

  post(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('POST', path, entries);
  }

  put(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('PUT', path, entries);
  }

  delete(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('DELETE', path, entries);
  }

  patch(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('PATCH', path, entries);
  }

  query(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('QUERY', path, entries);
  }

  head(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('HEAD', path, entries);
  }

  options(path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute('OPTIONS', path, entries);
  }
}

export interface GroupRouterHost {
  _addGroupRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    groupMiddleware: Middleware[],
    recordIntrospection?: boolean
  ): void;
  _pushAnyMethodRouteDefinition(path: string): void;
}

export interface RouteGroup {
  get(path: string, ...entries: RouteEntry[]): this;
  post(path: string, ...entries: RouteEntry[]): this;
  put(path: string, ...entries: RouteEntry[]): this;
  delete(path: string, ...entries: RouteEntry[]): this;
  patch(path: string, ...entries: RouteEntry[]): this;
  query(path: string, ...entries: RouteEntry[]): this;
  head(path: string, ...entries: RouteEntry[]): this;
  options(path: string, ...entries: RouteEntry[]): this;
  all(path: string, ...handlers: RouteHandler[]): this;
  redirect(from: string, to: string, status?: RedirectStatus): this;
  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
    callback?: (router: RouteGroup) => void
  ): this;
}

export class GroupRouter extends RoutableBase implements RouteGroup {
  private readonly parent: GroupRouterHost;
  private readonly prefix: string;
  private readonly middleware: Middleware[];

  constructor(parent: GroupRouterHost, prefix: string, middleware: Middleware[]) {
    super();
    this.parent = parent;
    this.prefix = prefix;
    this.middleware = middleware;
  }

  private fullPath(path: string): string {
    if (path === '/' || path === '') {
      return this.prefix;
    }
    const cleanPrefix = this.prefix.endsWith('/') ? this.prefix.slice(0, -1) : this.prefix;
    const cleanPath = path.startsWith('/') ? path : '/' + path;
    return cleanPrefix + cleanPath;
  }

  protected override _verbRoute(method: HttpMethod, path: string, entries: RouteEntry[]): this {
    this.parent._addGroupRoute(method, this.fullPath(path), entries, this.middleware);
    return this;
  }

  all(path: string, ...handlers: RouteHandler[]): this {
    for (const method of HTTP_METHODS) {
      this.parent._addGroupRoute(method, this.fullPath(path), handlers, this.middleware, false);
    }
    this.parent._pushAnyMethodRouteDefinition(this.fullPath(path));
    return this;
  }

  redirect(from: string, to: string, status: RedirectStatus = 301): this {
    registerRedirect(from, to, status, (method, _from, entries) => {
      this._verbRoute(method, from, entries);
    });
    return this;
  }

  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
    callback?: (router: RouteGroup) => void
  ): this {
    runRouteGroup(
      this.parent,
      this.fullPath(prefix),
      middlewareOrCallback,
      callback,
      this.middleware
    );
    return this;
  }
}

export function runRouteGroup(
  host: GroupRouterHost,
  prefix: string,
  middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
  callback: ((router: RouteGroup) => void) | undefined,
  inheritedMiddleware: Middleware[] = []
): void {
  const hasMw = Array.isArray(middlewareOrCallback);
  if (hasMw && !callback) {
    throw new RouterError('Callback function is required when providing middleware array', {
      code: 'NR_RTR_GROUP_CALLBACK_REQUIRED',
      fix: 'Pass a callback function as the third argument to router.group(prefix, middleware, (g) => { ... }).',
      details: { prefix },
    });
  }
  const middleware = hasMw ? middlewareOrCallback : [];
  const cb = hasMw ? callback! : middlewareOrCallback;

  const combined =
    inheritedMiddleware.length > 0 ? [...inheritedMiddleware, ...middleware] : middleware;
  cb(new GroupRouter(host, prefix, combined));
}
