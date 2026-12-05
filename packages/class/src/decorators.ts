import type { Constructor } from '@nextrush/di';
import { ClassError } from './errors.js';
import { normalizeValidationSpec } from './validation.js';
import type {
  ControllerDefinitionInput,
  ControllerMetadata,
  DualClassAndMethodDecorator,
  DualClassDecorator,
  DualMethodDecorator,
  ErrorConstructor,
  FilterInput,
  GuardInput,
  HttpMethod,
  InterceptorInput,
  MiddlewareFn,
  ModuleMetadata,
  ParamDescriptor,
  ParamSource,
  RedirectMetadata,
  RouteContext,
  RouteDocMetadata,
  RouteMetadata,
  RouteValidationConfig,
  ValidateOptions,
  ValidationInput,
} from './types.js';

const EMPTY_ARRAY: readonly never[] = Object.freeze([]);

interface MutableRouteMeta {
  method?: HttpMethod;
  path?: string;
  params: ParamDescriptor[];
  statusCode?: number;
  headers: [string, string][];
  redirect?: RedirectMetadata;
  guards: GuardInput[];
  interceptors: InterceptorInput[];
  middlewares: MiddlewareFn[];
  filters: FilterInput[];
  validations: RouteValidationConfig[];
  doc?: RouteDocMetadata;
}

interface MutableControllerMeta {
  prefix?: string;
  isController: boolean;
  guards: GuardInput[];
  interceptors: InterceptorInput[];
  middlewares: MiddlewareFn[];
  filters: FilterInput[];
  tags?: string[];
  routes: Map<string | symbol, MutableRouteMeta>;
}

interface Stage3DecoratorContext {
  readonly kind: 'class' | 'method' | 'getter' | 'setter' | 'field' | 'accessor';
  readonly name: string | symbol;
  readonly metadata?: Record<PropertyKey, unknown>;
}

function isStage3Context(value: unknown): value is Stage3DecoratorContext {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof (value as { kind?: unknown }).kind === 'string'
  );
}

/**
 * WeakMap-backed metadata stores — ZERO `reflect-metadata` required.
 * Supports BOTH legacy TypeScript decorators AND TC39 Stage 3 standard decorators
 * (linking Stage 3 `context.metadata` automatically on class decoration).
 */
const controllerStore = new WeakMap<object, MutableControllerMeta>();
const stage3MetaStore = new WeakMap<object, MutableControllerMeta>();
const moduleStore = new WeakMap<object, ModuleMetadata>();
const catchStore = new WeakMap<object, readonly ErrorConstructor[]>();

function createEmptyControllerMeta(): MutableControllerMeta {
  return {
    isController: false,
    guards: [],
    interceptors: [],
    middlewares: [],
    filters: [],
    routes: new Map(),
  };
}

function getOrCreateControllerMeta(target: object): MutableControllerMeta {
  let meta = controllerStore.get(target);
  if (!meta) {
    meta = createEmptyControllerMeta();
    controllerStore.set(target, meta);
  }
  return meta;
}

function getOrCreateStage3Meta(metadataObj: object): MutableControllerMeta {
  let meta = stage3MetaStore.get(metadataObj);
  if (!meta) {
    meta = createEmptyControllerMeta();
    stage3MetaStore.set(metadataObj, meta);
  }
  return meta;
}

function mergeTags(
  base: readonly string[] | undefined,
  next: readonly string[] | undefined,
): readonly string[] | undefined {
  if (!base || base.length === 0) return next;
  if (!next || next.length === 0) return base;
  const out = [...base];
  for (const tag of next) {
    if (!out.includes(tag)) out.push(tag);
  }
  return out;
}

function mergeRouteDoc(
  base: RouteDocMetadata | undefined,
  next: RouteDocMetadata | undefined,
): RouteDocMetadata | undefined {
  if (!base) return next;
  if (!next) return base;
  return {
    summary: next.summary ?? base.summary,
    description: next.description ?? base.description,
    tags: mergeTags(base.tags, next.tags),
    deprecated: next.deprecated ?? base.deprecated,
    visibility: next.visibility ?? base.visibility,
    request:
      base.request || next.request
        ? { ...base.request, ...next.request }
        : undefined,
    responses:
      base.responses || next.responses
        ? { ...base.responses, ...next.responses }
        : undefined,
  };
}

function mergeStage3MetaInto(target: object, metadataObj: object | undefined): void {
  if (!metadataObj) return;
  const staged = stage3MetaStore.get(metadataObj);
  if (!staged) return;

  const ctrl = getOrCreateControllerMeta(target);
  if (staged.isController) ctrl.isController = true;
  if (staged.prefix !== undefined && ctrl.prefix === undefined) {
    ctrl.prefix = staged.prefix;
  }
  if (staged.tags && !ctrl.tags) ctrl.tags = [...staged.tags];
  if (staged.guards.length > 0) {
    ctrl.guards.push(...staged.guards);
    staged.guards.length = 0;
  }
  if (staged.interceptors.length > 0) {
    ctrl.interceptors.push(...staged.interceptors);
    staged.interceptors.length = 0;
  }
  if (staged.middlewares.length > 0) {
    ctrl.middlewares.push(...staged.middlewares);
    staged.middlewares.length = 0;
  }
  if (staged.filters.length > 0) {
    ctrl.filters.push(...staged.filters);
    staged.filters.length = 0;
  }
  for (const [handlerName, sRoute] of staged.routes) {
    const dest = getOrCreateRouteMeta(target, handlerName);
    if (sRoute.method !== undefined) dest.method = sRoute.method;
    if (sRoute.path !== undefined) dest.path = sRoute.path;
    if (sRoute.statusCode !== undefined) dest.statusCode = sRoute.statusCode;
    if (sRoute.redirect !== undefined) dest.redirect = sRoute.redirect;
    if (sRoute.params.length > 0) dest.params.push(...sRoute.params);
    if (sRoute.headers.length > 0) dest.headers.push(...sRoute.headers);
    if (sRoute.guards.length > 0) dest.guards.push(...sRoute.guards);
    if (sRoute.interceptors.length > 0) dest.interceptors.push(...sRoute.interceptors);
    if (sRoute.middlewares.length > 0) dest.middlewares.push(...sRoute.middlewares);
    if (sRoute.filters.length > 0) dest.filters.push(...sRoute.filters);
    if (sRoute.validations.length > 0) dest.validations.push(...sRoute.validations);
    if (sRoute.doc) dest.doc = mergeRouteDoc(dest.doc, sRoute.doc);
  }
  staged.routes.clear();
}

function getOrCreateRouteMetaFromContainer(
  ctrl: MutableControllerMeta,
  handlerName: string | symbol,
): MutableRouteMeta {
  let route = ctrl.routes.get(handlerName);
  if (!route) {
    route = {
      params: [],
      headers: [],
      guards: [],
      interceptors: [],
      middlewares: [],
      filters: [],
      validations: [],
    };
    ctrl.routes.set(handlerName, route);
  }
  return route;
}

function getOrCreateRouteMeta(
  target: object,
  handlerName: string | symbol,
): MutableRouteMeta {
  return getOrCreateRouteMetaFromContainer(getOrCreateControllerMeta(target), handlerName);
}

function resolveMethodRouteTarget(
  targetOrMethod: object,
  propertyKeyOrContext: string | symbol | Stage3DecoratorContext,
): MutableRouteMeta {
  if (isStage3Context(propertyKeyOrContext)) {
    if (propertyKeyOrContext.kind !== 'method') {
      throw new ClassError(
        `Route decorator can only be applied to methods (received kind "${propertyKeyOrContext.kind}" on "${String(propertyKeyOrContext.name)}").`,
        'CLASS_INVALID_DECORATOR_TARGET',
      );
    }
    const metaObj = propertyKeyOrContext.metadata;
    if (!metaObj) {
      throw new ClassError(
        `Stage 3 decorator on "${String(propertyKeyOrContext.name)}" requires runtime Symbol.metadata support (enable Node 24+/TS 5.2+ metadata or use defineController()).`,
        'CLASS_STAGE3_METADATA_UNSUPPORTED',
      );
    }
    return getOrCreateRouteMetaFromContainer(
      getOrCreateStage3Meta(metaObj),
      propertyKeyOrContext.name,
    );
  }
  return getOrCreateRouteMeta(targetOrMethod.constructor, propertyKeyOrContext);
}

export function normalizePath(prefix: string, routePath: string): string {
  const parts: string[] = [];
  for (const raw of [prefix, routePath]) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '/') continue;
    const cleaned = trimmed.replace(/^\/+|\/+$/g, '');
    if (cleaned) parts.push(cleaned);
  }
  return '/' + parts.join('/');
}

export function Controller(prefix = ''): DualClassDecorator {
  return (target: object, context?: unknown): undefined => {
    if (isStage3Context(context)) {
      if (context.kind !== 'class') {
        throw new ClassError(
          `@Controller() can only decorate a class (received "${context.kind}").`,
          'CLASS_INVALID_DECORATOR_TARGET',
        );
      }
      mergeStage3MetaInto(target, context.metadata);
    } else if (typeof target !== 'function') {
      throw new ClassError(
        '@Controller() can only decorate a class constructor.',
        'CLASS_INVALID_DECORATOR_TARGET',
      );
    }
    const meta = getOrCreateControllerMeta(target);
    meta.isController = true;
    meta.prefix = prefix;
  };
}

export interface RouteOptions {
  readonly middleware?: readonly MiddlewareFn[];
}

function createMethodDecorator(method: HttpMethod) {
  return (path = '', options?: RouteOptions): DualMethodDecorator =>
    (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
      const route = resolveMethodRouteTarget(target, propertyKey);
      route.method = method;
      route.path = path;
      if (options?.middleware && options.middleware.length > 0) {
        route.middlewares.unshift(...options.middleware);
      }
    };
}

export const Get = createMethodDecorator('GET');
export const Post = createMethodDecorator('POST');
export const Put = createMethodDecorator('PUT');
export const Patch = createMethodDecorator('PATCH');
export const Delete = createMethodDecorator('DELETE');
export const Head = createMethodDecorator('HEAD');
export const Options = createMethodDecorator('OPTIONS');
export const All = createMethodDecorator('ALL');

function createBuiltinParamDecorator(source: ParamSource) {
  return (key?: string): ParameterDecorator =>
    (target, propertyKey, parameterIndex) => {
      if (typeof parameterIndex !== 'number' || propertyKey === undefined) {
        throw new ClassError(
          'Parameter decorators (@Param/@Query/@Body/@Header/@Ctx/@Validated) require experimentalDecorators or defineController().',
          'CLASS_STAGE3_PARAM_DECORATOR_UNSUPPORTED',
        );
      }
      const ctor = target.constructor;
      const route = getOrCreateRouteMeta(ctor, propertyKey);
      route.params.push({ index: parameterIndex, source, key });
    };
}

/**
 * Defines a custom controller parameter decorator using the request `RouteContext`.
 */
export function createParamDecorator<TData = unknown>(
  factory: (data: TData, ctx: RouteContext) => unknown,
): (data?: TData) => ParameterDecorator {
  if (typeof factory !== 'function') {
    throw new ClassError(
      'createParamDecorator(factory) requires a factory function (data, ctx) => value.',
      'CLASS_INVALID_PARAM_FACTORY',
    );
  }
  return (data?: TData): ParameterDecorator =>
    (target, propertyKey, parameterIndex) => {
      if (typeof parameterIndex !== 'number' || propertyKey === undefined) {
        throw new ClassError(
          'Custom parameter decorators require experimentalDecorators or defineController().',
          'CLASS_STAGE3_PARAM_DECORATOR_UNSUPPORTED',
        );
      }
      const ctor = target.constructor;
      const route = getOrCreateRouteMeta(ctor, propertyKey);
      route.params.push({
        index: parameterIndex,
        source: 'custom',
        customFn: factory as (d: unknown, c: RouteContext) => unknown,
        customData: data,
      });
    };
}

export const Param = createBuiltinParamDecorator('param');
export const Query = createBuiltinParamDecorator('query');
export const Body = createBuiltinParamDecorator('body');
export const Header = createBuiltinParamDecorator('header');
export const Ctx = (): ParameterDecorator => createBuiltinParamDecorator('ctx')(undefined);

/**
 * Injects the coerced validated bag (`validated(ctx)`) or a specific target
 * (`'body' | 'query' | 'params'`) produced by `@Validate(...)` (RFC-004 v5).
 */
export const Validated = (
  target?: 'body' | 'query' | 'params',
): ParameterDecorator => createBuiltinParamDecorator('validated')(target);

export function HttpCode(statusCode: number): DualMethodDecorator {
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    route.statusCode = statusCode;
  };
}

export function SetHeader(name: string, value: string): DualMethodDecorator {
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    // Decorators evaluate bottom-to-top; unshift preserves top-to-bottom declaration order.
    route.headers.unshift([name, value]);
  };
}

export function Redirect(url: string, status = 302): DualMethodDecorator {
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    route.redirect = { url, status };
  };
}

/**
 * Attaches Standard Schema request validation (Zod, Valibot, ArkType) to a route
 * AND auto-contributes `metadata.request` for RFC-002 / OpenAPI renderers.
 */
export function Validate(
  input: ValidationInput,
  options?: ValidateOptions,
): DualMethodDecorator {
  const spec = normalizeValidationSpec(input);
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    route.validations.unshift({ spec, options });
  };
}

/**
 * Contributes universal RFC-002 route metadata (`summary`, `description`, `tags`,
 * `deprecated`, `visibility`, `responses`) with 0 ns hot-path overhead.
 */
export function Endpoint(doc: RouteDocMetadata): DualMethodDecorator {
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    route.doc = mergeRouteDoc(route.doc, doc);
  };
}

export function Summary(summary: string): DualMethodDecorator {
  return Endpoint({ summary });
}

export function Deprecated(): DualMethodDecorator {
  return Endpoint({ deprecated: true });
}

export function Tags(...tags: string[]): DualClassAndMethodDecorator {
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.tags = mergeTags(tags, ctrl.tags) as string[];
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.doc = mergeRouteDoc({ tags }, route.doc);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.tags = mergeTags(tags, ctrl.tags) as string[];
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.doc = mergeRouteDoc({ tags }, route.doc);
    }
  }) as DualClassAndMethodDecorator;
}

export function UseMiddleware(
  ...middlewares: MiddlewareFn[]
): DualClassAndMethodDecorator {
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.middlewares.unshift(...middlewares);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.middlewares.unshift(...middlewares);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.middlewares.unshift(...middlewares);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.middlewares.unshift(...middlewares);
    }
  }) as DualClassAndMethodDecorator;
}

export function UseGuard(
  ...guards: GuardInput[]
): DualClassAndMethodDecorator {
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.guards.unshift(...guards);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.guards.unshift(...guards);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.guards.unshift(...guards);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.guards.unshift(...guards);
    }
  }) as DualClassAndMethodDecorator;
}

export function UseInterceptor(
  ...interceptors: InterceptorInput[]
): DualClassAndMethodDecorator {
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.interceptors.unshift(...interceptors);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.interceptors.unshift(...interceptors);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.interceptors.unshift(...interceptors);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.interceptors.unshift(...interceptors);
    }
  }) as DualClassAndMethodDecorator;
}

export function UseFilter(
  ...filters: FilterInput[]
): DualClassAndMethodDecorator {
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.filters.unshift(...filters);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.filters.unshift(...filters);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.filters.unshift(...filters);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.filters.unshift(...filters);
    }
  }) as DualClassAndMethodDecorator;
}

export function Catch(...errors: ErrorConstructor[]): DualClassDecorator {
  return (target: object, context?: unknown): undefined => {
    if (isStage3Context(context)) {
      if (context.kind !== 'class') {
        throw new ClassError(
          `@Catch() can only decorate a class (received "${context.kind}").`,
          'CLASS_INVALID_DECORATOR_TARGET',
        );
      }
    } else if (typeof target !== 'function') {
      throw new ClassError(
        '@Catch() can only decorate a class constructor.',
        'CLASS_INVALID_DECORATOR_TARGET',
      );
    }
    catchStore.set(target, errors.length === 0 ? EMPTY_ARRAY : Object.freeze([...errors]));
  };
}

export function Module(metadata: ModuleMetadata): DualClassDecorator {
  return (target: object, context?: unknown): undefined => {
    if (isStage3Context(context)) {
      if (context.kind !== 'class') {
        throw new ClassError(
          `@Module() can only decorate a class (received "${context.kind}").`,
          'CLASS_INVALID_DECORATOR_TARGET',
        );
      }
    } else if (typeof target !== 'function') {
      throw new ClassError(
        '@Module() can only decorate a class constructor.',
        'CLASS_INVALID_DECORATOR_TARGET',
      );
    }
    moduleStore.set(target, Object.freeze({ ...metadata }));
  };
}

/**
 * Zero-decorator, zero-reflection controller wiring helper (RFC-051).
 * Works natively in bare `tsx`, `esbuild`, Bun, Deno, and Node native TS stripping.
 */
export function defineController<TInstance extends object>(
  definition: ControllerDefinitionInput<TInstance>,
): Constructor<TInstance> {
  const { target } = definition;
  const ctrl = getOrCreateControllerMeta(target);
  ctrl.isController = true;
  ctrl.prefix = definition.prefix ?? '';
  if (definition.tags) ctrl.tags = [...definition.tags];
  if (definition.guards) ctrl.guards.push(...definition.guards);
  if (definition.interceptors) ctrl.interceptors.push(...definition.interceptors);
  if (definition.middlewares) ctrl.middlewares.push(...definition.middlewares);
  if (definition.filters) ctrl.filters.push(...definition.filters);

  for (const r of definition.routes) {
    const route = getOrCreateRouteMeta(target, r.handler);
    route.method = r.method;
    route.path = r.path ?? '';
    route.statusCode = r.statusCode;
    route.redirect = r.redirect;
    if (r.headers) {
      for (const [k, v] of Object.entries(r.headers)) {
        route.headers.push([k, v]);
      }
    }
    if (r.params) {
      for (let i = 0; i < r.params.length; i++) {
        const p = r.params[i]!;
        route.params.push({ index: i, source: p.source, key: p.key });
      }
    }
    if (r.guards) route.guards.push(...r.guards);
    if (r.interceptors) route.interceptors.push(...r.interceptors);
    if (r.middlewares) route.middlewares.push(...r.middlewares);
    if (r.filters) route.filters.push(...r.filters);
    if (r.validate) {
      route.validations.push({
        spec: normalizeValidationSpec(r.validate),
        options: r.validateOptions,
      });
    }
    if (r.endpoint) {
      route.doc = mergeRouteDoc(route.doc, r.endpoint);
    }
  }

  return target;
}

function freezeOrEmpty<T>(items: readonly T[]): readonly T[] {
  return items.length === 0 ? EMPTY_ARRAY : Object.freeze([...items]);
}

/**
 * Reads controller metadata including prototype-chain inheritance (`BaseController -> ChildController`)
 * once at boot time (0 ns hot-path cost) while sharing frozen `EMPTY_ARRAY` for empty collections.
 */
export function getControllerMetadata(target: Constructor): ControllerMetadata | undefined {
  const chain: MutableControllerMeta[] = [];
  let cursor: unknown = target;
  let hasControllerMarker = false;

  while (typeof cursor === 'function' && cursor !== Function.prototype && cursor !== Object) {
    const meta = controllerStore.get(cursor);
    if (meta) {
      if (meta.isController) hasControllerMarker = true;
      chain.push(meta);
    }
    cursor = Object.getPrototypeOf(cursor);
  }

  if (!hasControllerMarker || chain.length === 0) return undefined;
  chain.reverse(); // Base -> Child

  let prefix = '';
  const guards: GuardInput[] = [];
  const interceptors: InterceptorInput[] = [];
  const middlewares: MiddlewareFn[] = [];
  const filters: FilterInput[] = [];
  let tags: string[] | undefined;
  const mergedRoutes = new Map<string | symbol, MutableRouteMeta>();

  for (const m of chain) {
    if (m.prefix !== undefined) prefix = m.prefix;
    if (m.guards.length > 0) guards.push(...m.guards);
    if (m.interceptors.length > 0) interceptors.push(...m.interceptors);
    if (m.middlewares.length > 0) middlewares.push(...m.middlewares);
    // Most-specific filters win: ChildController filters run BEFORE BaseController filters.
    if (m.filters.length > 0) filters.unshift(...m.filters);
    if (m.tags) tags = mergeTags(tags, m.tags) as string[];

    for (const [handlerName, r] of m.routes) {
      const prev = mergedRoutes.get(handlerName);
      if (!prev) {
        mergedRoutes.set(handlerName, {
          method: r.method,
          path: r.path,
          params: [...r.params],
          statusCode: r.statusCode,
          headers: [...r.headers],
          redirect: r.redirect,
          guards: [...r.guards],
          interceptors: [...r.interceptors],
          middlewares: [...r.middlewares],
          filters: [...r.filters],
          validations: [...r.validations],
          doc: r.doc,
        });
      } else {
        // Child overrides parent route properties while inheriting unspecified metadata.
        if (r.method !== undefined) prev.method = r.method;
        if (r.path !== undefined) prev.path = r.path;
        if (r.params.length > 0) prev.params = [...r.params];
        if (r.statusCode !== undefined) prev.statusCode = r.statusCode;
        if (r.headers.length > 0) prev.headers.push(...r.headers);
        if (r.redirect !== undefined) prev.redirect = r.redirect;
        if (r.guards.length > 0) prev.guards.push(...r.guards);
        if (r.interceptors.length > 0) prev.interceptors.push(...r.interceptors);
        if (r.middlewares.length > 0) prev.middlewares.push(...r.middlewares);
        if (r.filters.length > 0) prev.filters.unshift(...r.filters);
        if (r.validations.length > 0) prev.validations.push(...r.validations);
        if (r.doc) prev.doc = mergeRouteDoc(prev.doc, r.doc);
      }
    }
  }

  const routes: RouteMetadata[] = [];
  for (const [handlerName, r] of mergedRoutes) {
    if (!r.method) continue;
    const sortedParams =
      r.params.length <= 1 ? r.params : [...r.params].sort((a, b) => a.index - b.index);
    const mergedDoc = mergeRouteDoc(tags ? { tags } : undefined, r.doc);
    routes.push(
      Object.freeze({
        method: r.method,
        path: r.path ?? '',
        handlerName,
        params: freezeOrEmpty(sortedParams),
        statusCode: r.statusCode,
        headers:
          r.headers.length > 0
            ? Object.freeze(r.headers.map(([k, v]) => [k, v] as const))
            : undefined,
        redirect: r.redirect ? Object.freeze({ ...r.redirect }) : undefined,
        guards: freezeOrEmpty(r.guards),
        interceptors: freezeOrEmpty(r.interceptors),
        middlewares: freezeOrEmpty(r.middlewares),
        filters: freezeOrEmpty(r.filters),
        validations: freezeOrEmpty(r.validations),
        doc: mergedDoc ? Object.freeze(mergedDoc) : undefined,
      }),
    );
  }

  return Object.freeze({
    target,
    prefix,
    routes: freezeOrEmpty(routes),
    guards: freezeOrEmpty(guards),
    interceptors: freezeOrEmpty(interceptors),
    middlewares: freezeOrEmpty(middlewares),
    filters: freezeOrEmpty(filters),
    tags: tags ? Object.freeze(tags) : undefined,
  });
}

export function getModuleMetadata(target: Constructor): ModuleMetadata | undefined {
  return moduleStore.get(target);
}

export function getCatchErrors(target: object): readonly ErrorConstructor[] {
  return catchStore.get(target) ?? EMPTY_ARRAY;
}
