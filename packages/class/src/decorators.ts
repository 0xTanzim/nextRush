import type { Constructor } from '@nextrush/di';
import type { Middleware as CoreMiddleware, SecurityCapability } from '@nextrush/types';
import { joinNormalizedPath } from '@nextrush/http-codec/text';
import { acceptQuery } from '@nextrush/router';
import {
  CLASS_PARAM_DECORATOR_FACTORY_KEY,
  GUARD_DENY_STATUS_KEY,
  GUARD_SKIP_ON_OPTIONAL_KEY,
  GUARD_SKIP_ON_PUBLIC_KEY,
  StageEffects,
  TENANCY_ROUTE_MODE_KEY,
  isRouteAuthPolicy,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import { ClassError } from './errors.js';
import { isStandardSchema, normalizeValidationSpec } from './validation.js';
import {
  ROUTE_METADATA,
  type ControllerDefinitionInput,
  type ControllerMetadata,
  type DualClassAndMethodDecorator,
  type DualClassDecorator,
  type DualMethodDecorator,
  type ErrorConstructor,
  type FilterInput,
  type GuardInput,
  type HttpMethod,
  type InterceptorInput,
  type MiddlewareFn,
  type ModuleMetadata,
  type ParamDescriptor,
  type ParamSource,
  type RedirectMetadata,
  type RouteAuthPolicy,
  type RouteContext,
  type RouteDocMetadata,
  type RouteMetadata,
  type Stage3DecoratorContextMeta,
  type RouteValidationConfig,
  type StandardSchemaV1,
  type ValidateOptions,
  type ValidationInput,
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
  authPolicy?: RouteAuthPolicy;
  doc?: RouteDocMetadata;
  metadata?: Map<string | symbol, unknown>;
}

interface MutableControllerMeta {
  prefix?: string;
  isController: boolean;
  guards: GuardInput[];
  interceptors: InterceptorInput[];
  middlewares: MiddlewareFn[];
  filters: FilterInput[];
  tags?: string[];
  authPolicy?: RouteAuthPolicy;
  metadata?: Map<string | symbol, unknown>;
  routes: Map<string | symbol, MutableRouteMeta>;
}

interface Stage3DecoratorContext {
  readonly kind: 'class' | 'method' | 'getter' | 'setter' | 'field' | 'accessor';
  readonly name: string | symbol;
  readonly metadata?: Record<PropertyKey, unknown> | undefined;
}

export function isStage3Context(value: unknown): value is Stage3DecoratorContext & Stage3DecoratorContextMeta {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof (value as { kind?: unknown }).kind === 'string'
  );
}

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

function mergeResponseHeaders(
  base: RouteDocMetadata['responseHeaders'],
  next: RouteDocMetadata['responseHeaders'],
): RouteDocMetadata['responseHeaders'] {
  if (!base) return next;
  if (!next) return base;
  const out: Record<number, Record<string, { readonly description?: string; readonly schema?: StandardSchemaV1 }>> = {};
  for (const [codeKey, headers] of Object.entries(base)) {
    out[Number(codeKey)] = { ...headers };
  }
  for (const [codeKey, headers] of Object.entries(next)) {
    const code = Number(codeKey);
    out[code] = { ...out[code], ...headers };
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
    statusCode: next.statusCode ?? base.statusCode,
    operationId: next.operationId ?? base.operationId,
    security: next.security ?? base.security,
    requestMediaType: next.requestMediaType ?? base.requestMediaType,
    responseMediaType: next.responseMediaType ?? base.responseMediaType,
    tags: mergeTags(base.tags, next.tags),
    deprecated: next.deprecated ?? base.deprecated,
    visibility: next.visibility ?? base.visibility,
    acceptQuery: mergeTags(base.acceptQuery, next.acceptQuery),
    authPolicy: next.authPolicy ?? base.authPolicy,
    request:
      base.request || next.request
        ? { ...base.request, ...next.request }
        : undefined,
    responses:
      base.responses || next.responses
        ? { ...base.responses, ...next.responses }
        : undefined,
    responseDescriptions:
      base.responseDescriptions || next.responseDescriptions
        ? { ...base.responseDescriptions, ...next.responseDescriptions }
        : undefined,
    responseHeaders: mergeResponseHeaders(base.responseHeaders, next.responseHeaders),
  };
}

function invalidAuthPolicyError(policy: unknown, targetLabel?: string): ClassError {
  return new ClassError(
    `Invalid auth policy "${String(policy)}"${targetLabel ? ` on ${targetLabel}` : ''}.`,
    'CLASS_INVALID_AUTH_POLICY',
    {
      fix: "Pass 'public', 'optional', 'authenticated', 'authorized', or 'webhook-hmac' to @AuthPolicy().",
    },
  );
}

function assignAuthPolicy(
  dest: { authPolicy?: RouteAuthPolicy },
  policy: RouteAuthPolicy,
  targetLabel: string,
): void {
  if (dest.authPolicy !== undefined && dest.authPolicy !== policy) {
    throw new ClassError(
      `Conflicting auth policies ("${dest.authPolicy}" vs "${policy}") on ${targetLabel}.`,
      'CLASS_CONFLICTING_AUTH_POLICY',
      {
        fix: `Keep a single @AuthPolicy() or @Public() on ${targetLabel}.`,
      },
    );
  }
  dest.authPolicy = policy;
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
  if (staged.metadata && staged.metadata.size > 0) {
    ctrl.metadata ??= new Map();
    for (const [k, v] of staged.metadata) ctrl.metadata.set(k, v);
    staged.metadata.clear();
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
    if (sRoute.authPolicy !== undefined) {
      assignAuthPolicy(dest, sRoute.authPolicy, `method "${String(handlerName)}"`);
    }
    if (sRoute.doc) dest.doc = mergeRouteDoc(dest.doc, sRoute.doc);
    if (sRoute.metadata && sRoute.metadata.size > 0) {
      dest.metadata ??= new Map();
      for (const [k, v] of sRoute.metadata) dest.metadata.set(k, v);
    }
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
  return joinNormalizedPath(prefix.trim(), routePath.trim());
}

export interface ControllerOptions {
  readonly path?: string | undefined;
}

export type ControllerOptionsInput = string | ControllerOptions;

export function Controller(prefixOrOptions: ControllerOptionsInput = ''): DualClassDecorator {
  const input: unknown = prefixOrOptions;
  const p = typeof input === 'object' && input ? (input as { readonly path?: unknown }).path : input;
  const raw = p === undefined ? '' : p;
  if (typeof raw !== 'string') {
    throw new ClassError('@Controller: path', 'CLASS_INVALID_DECORATOR_TARGET');
  }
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
    meta.prefix = raw;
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
export const HttpQuery = createMethodDecorator('QUERY');
export const Head = createMethodDecorator('HEAD');
export const Options = createMethodDecorator('OPTIONS');
export const All = createMethodDecorator('ALL');

const PARAM_VALIDATION_TARGET: Readonly<
  Partial<Record<ParamSource, 'params' | 'query' | 'body' | 'headers'>>
> = Object.freeze({
  param: 'params',
  query: 'query',
  body: 'body',
  header: 'headers',
});

function createBuiltinParamDecorator(source: ParamSource) {
  const validationTarget = PARAM_VALIDATION_TARGET[source];
  return (keyOrSchema?: string | StandardSchemaV1, options?: ValidateOptions): ParameterDecorator =>
    (target, propertyKey, parameterIndex) => {
      if (typeof parameterIndex !== 'number' || propertyKey === undefined) {
        throw new ClassError(
          'Parameter decorators (@Param/@Query/@Body/@Header/@Ctx/@Validated) require experimentalDecorators or defineController().',
          'CLASS_STAGE3_PARAM_DECORATOR_UNSUPPORTED',
        );
      }
      const ctor = target.constructor;
      const route = getOrCreateRouteMeta(ctor, propertyKey);
      if (keyOrSchema !== undefined && typeof keyOrSchema !== 'string') {
        const rawSchema: unknown = keyOrSchema;
        if (validationTarget !== undefined && isStandardSchema(rawSchema)) {
          const spec = normalizeValidationSpec({ [validationTarget]: rawSchema });
          route.validations.unshift({ spec, options });
          route.params.push({ index: parameterIndex, source: 'validated', key: validationTarget });
          return;
        }
        throw new ClassError(
          `@${source[0]!.toUpperCase()}${source.slice(1)}() expected a string key or a Standard Schema v1 validator, received ${rawSchema === null ? 'null' : typeof rawSchema}.`,
          'CLASS_INVALID_DECORATOR_TARGET',
          {
            fix: 'Pass a string field key or a Standard Schema v1 object (Zod v4+, Valibot, ArkType, or @nextrush/validation).',
          },
        );
      }
      route.params.push({
        index: parameterIndex,
        source,
        key: typeof keyOrSchema === 'string' ? keyOrSchema : undefined,
      });
    };
}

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

(globalThis as Record<PropertyKey, unknown>)[CLASS_PARAM_DECORATOR_FACTORY_KEY] =
  createParamDecorator;

export interface ValidatedParamDecorator {
  (key?: string): ParameterDecorator;
  (schema: StandardSchemaV1, options?: ValidateOptions): ParameterDecorator;
}

export const Param: ValidatedParamDecorator = createBuiltinParamDecorator('param');
export const Query: ValidatedParamDecorator = createBuiltinParamDecorator('query');
export const Body: ValidatedParamDecorator = createBuiltinParamDecorator('body');
export const Header: ValidatedParamDecorator = createBuiltinParamDecorator('header');
export const Ctx = (): ParameterDecorator => createBuiltinParamDecorator('ctx')(undefined);

export const Validated = (
  target?: 'body' | 'query' | 'params' | 'headers',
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

export function AcceptQuery(...mediaTypes: string[]): DualMethodDecorator {
  const mw = acceptQuery(mediaTypes);
  const meta = (mw as unknown as Record<symbol, { acceptQuery?: readonly string[] }>)[ROUTE_METADATA];
  const normalized = meta?.acceptQuery;
  return (target: object, propertyKey: string | symbol | Stage3DecoratorContext): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKey);
    route.doc = mergeRouteDoc(route.doc, { acceptQuery: normalized });
  };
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

export function AuthPolicy(policy: RouteAuthPolicy): DualClassAndMethodDecorator {
  if (!isRouteAuthPolicy(policy)) throw invalidAuthPolicyError(policy);
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        const ctrl = getOrCreateControllerMeta(target);
        mergeStage3MetaInto(target, propertyKey.metadata);
        assignAuthPolicy(ctrl, policy, `controller "${propertyKey.name ? String(propertyKey.name) : '<Anonymous>'}"`);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        assignAuthPolicy(route, policy, `method "${String(propertyKey.name)}"`);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      const name = typeof target === 'function' ? target.name || '<Anonymous>' : '<Anonymous>';
      assignAuthPolicy(ctrl, policy, `controller "${name}"`);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      assignAuthPolicy(route, policy, `method "${String(propertyKey)}"`);
    }
  }) as DualClassAndMethodDecorator;
}

export interface PublicOptions {
  readonly tenant?: 'skip' | 'optional';
}

export function Public(options?: PublicOptions): DualClassAndMethodDecorator {
  const rawTenantMode: unknown = options?.tenant;
  if (rawTenantMode !== undefined && rawTenantMode !== 'skip' && rawTenantMode !== 'optional') {
    throw new ClassError(
      `Invalid tenant option "${typeof rawTenantMode === 'string' ? rawTenantMode : typeof rawTenantMode}" in @Public().`,
      'CLASS_INVALID_DECORATOR_TARGET',
      { fix: "Pass { tenant: 'skip' } or { tenant: 'optional' } to @Public()." },
    );
  }
  const tenantMode = rawTenantMode;
  const authDecorator = AuthPolicy('public');
  if (tenantMode === undefined) return authDecorator;
  const tenantDecorator = SetMetadata(TENANCY_ROUTE_MODE_KEY, tenantMode);
  return ((target: object, propertyKey?: string | symbol | Stage3DecoratorContext, descriptor?: PropertyDescriptor) => {
    (authDecorator as (...args: unknown[]) => unknown)(target, propertyKey, descriptor);
    (tenantDecorator as (...args: unknown[]) => unknown)(target, propertyKey, descriptor);
  }) as DualClassAndMethodDecorator;
}

export function UseMiddleware(
  ...middlewares: MiddlewareFn[]
): DualClassAndMethodDecorator;
export function UseMiddleware(
  ...middlewares: (MiddlewareFn | CoreMiddleware)[]
): DualClassAndMethodDecorator;
export function UseMiddleware(
  ...middlewares: (MiddlewareFn | CoreMiddleware)[]
): DualClassAndMethodDecorator {
  const fns = middlewares as MiddlewareFn[];
  return ((
    target: object,
    propertyKey?: string | symbol | Stage3DecoratorContext,
  ) => {
    if (isStage3Context(propertyKey)) {
      if (propertyKey.kind === 'class') {
        mergeStage3MetaInto(target, propertyKey.metadata);
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.middlewares.unshift(...fns);
      } else {
        const route = resolveMethodRouteTarget(target, propertyKey);
        route.middlewares.unshift(...fns);
      }
      return;
    }
    if (propertyKey === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.middlewares.unshift(...fns);
    } else {
      const route = getOrCreateRouteMeta(target.constructor, propertyKey);
      route.middlewares.unshift(...fns);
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

export type GuardEffectName = 'authn' | 'authz' | 'identity' | 'validates';

export interface GuardEffectsOptions {
  readonly denyStatus?: 401 | 403 | 404;
  readonly capabilities?: readonly SecurityCapability[];
  readonly skipOnPublic?: boolean;
  readonly skipOnOptional?: boolean;
}

const GUARD_EFFECT_MASKS: Readonly<Record<GuardEffectName, number>> = Object.freeze({
  authn: StageEffects.ENFORCES_AUTHN,
  authz: StageEffects.ENFORCES_AUTHZ,
  identity: StageEffects.PARSES_IDENTITY,
  validates: StageEffects.VALIDATES_INPUT,
});

export function GuardEffects(
  effects: GuardEffectName | readonly GuardEffectName[],
  options?: GuardEffectsOptions,
): DualClassDecorator {
  const list = typeof effects === 'string' ? [effects] : effects;
  let mask: number = StageEffects.NONE;
  for (const name of list) {
    const bit = Object.hasOwn(GUARD_EFFECT_MASKS, name) ? GUARD_EFFECT_MASKS[name] : undefined;
    if (bit === undefined) {
      throw new ClassError(
        `Invalid guard effect "${name}" in @GuardEffects().`,
        'CLASS_INVALID_DECORATOR_TARGET',
        { fix: "Pass 'authn', 'authz', 'identity', or 'validates' to @GuardEffects()." },
      );
    }
    mask |= bit;
  }
  const rawDenyStatus: unknown = options?.denyStatus;
  if (
    rawDenyStatus !== undefined &&
    rawDenyStatus !== 401 &&
    rawDenyStatus !== 403 &&
    rawDenyStatus !== 404
  ) {
    throw new ClassError(
      `Invalid denyStatus "${typeof rawDenyStatus === 'number' || typeof rawDenyStatus === 'string' ? String(rawDenyStatus) : typeof rawDenyStatus}" in @GuardEffects().`,
      'CLASS_INVALID_DECORATOR_TARGET',
      { fix: 'Pass 401, 403, or 404 to @GuardEffects(..., { denyStatus }).' },
    );
  }
  return (target: object, context?: unknown): undefined => {
    if (isStage3Context(context)) {
      if (context.kind !== 'class') {
        throw new ClassError(
          `@GuardEffects() can only decorate a guard class (received "${context.kind}").`,
          'CLASS_INVALID_DECORATOR_TARGET',
        );
      }
    } else if (typeof target !== 'function') {
      throw new ClassError(
        '@GuardEffects() can only decorate a guard class constructor.',
        'CLASS_INVALID_DECORATOR_TARGET',
      );
    }
    if (mask !== StageEffects.NONE) {
      tagStageEffects(target as unknown as CoreMiddleware, mask);
    }
    if (options?.denyStatus !== undefined) {
      Object.defineProperty(target, GUARD_DENY_STATUS_KEY, {
        value: options.denyStatus,
        enumerable: false,
        configurable: true,
      });
    }
    if (options?.skipOnPublic === true) {
      Object.defineProperty(target, GUARD_SKIP_ON_PUBLIC_KEY, {
        value: true,
        enumerable: false,
        configurable: true,
      });
    }
    if (options?.skipOnOptional === true) {
      Object.defineProperty(target, GUARD_SKIP_ON_OPTIONAL_KEY, {
        value: true,
        enumerable: false,
        configurable: true,
      });
    }
    if (options?.capabilities !== undefined && options.capabilities.length > 0) {
      tagSecurityCapabilities(target as unknown as CoreMiddleware, options.capabilities);
    }
  };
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

function writeMetadataEntries(
  dest: Map<string | symbol, unknown>,
  input: Readonly<Record<string | symbol, unknown>> | ReadonlyMap<string | symbol, unknown>,
): void {
  if (input instanceof Map) {
    const map = input as ReadonlyMap<string | symbol, unknown>;
    for (const [k, v] of map) dest.set(k, v);
    return;
  }
  for (const k of Reflect.ownKeys(input)) {
    dest.set(k, (input as Record<string | symbol, unknown>)[k]);
  }
}

export function Returns(
  status: number,
  schema: StandardSchemaV1,
  options?: { readonly description?: string },
): DualMethodDecorator {
  const decorator = (
    target: object,
    propertyKeyOrContext: string | symbol | Stage3DecoratorContext,
  ): undefined => {
    const route = resolveMethodRouteTarget(target, propertyKeyOrContext);
    const patch: RouteDocMetadata = {
      responses: { [status]: schema },
      ...(options?.description ? { responseDescriptions: { [status]: options.description } } : {}),
    };
    route.doc = mergeRouteDoc(route.doc, patch);
    return undefined;
  };
  return decorator;
}

export function SetMetadata(
  key: string | symbol,
  value: unknown,
): DualClassAndMethodDecorator {
  const decorator = (
    target: object,
    propertyKeyOrContext?: string | symbol | Stage3DecoratorContext,
  ): undefined => {
    if (propertyKeyOrContext === undefined) {
      const ctrl = getOrCreateControllerMeta(target);
      ctrl.metadata ??= new Map();
      ctrl.metadata.set(key, value);
      return undefined;
    }
    if (isStage3Context(propertyKeyOrContext)) {
      if (propertyKeyOrContext.kind === 'class') {
        const ctrl = getOrCreateControllerMeta(target);
        ctrl.metadata ??= new Map();
        ctrl.metadata.set(key, value);
        mergeStage3MetaInto(target, propertyKeyOrContext.metadata);
        return undefined;
      }
      const route = resolveMethodRouteTarget(target, propertyKeyOrContext);
      route.metadata ??= new Map();
      route.metadata.set(key, value);
      return undefined;
    }
    const route = resolveMethodRouteTarget(target, propertyKeyOrContext);
    route.metadata ??= new Map();
    route.metadata.set(key, value);
    return undefined;
  };
  return decorator as DualClassAndMethodDecorator;
}

export function createMetadataDecorator<TArgs extends unknown[]>(
  key: string | symbol,
  transform?: (...args: TArgs) => unknown,
): (...args: TArgs) => DualClassAndMethodDecorator {
  return (...args: TArgs): DualClassAndMethodDecorator => {
    const value = transform ? transform(...args) : args.length <= 1 ? args[0] : args;
    return SetMetadata(key, value);
  };
}

export function defineController<TInstance extends object>(
  definition: ControllerDefinitionInput<TInstance>,
): Constructor<TInstance> {
  const { target } = definition;
  const ctrl = getOrCreateControllerMeta(target);
  ctrl.isController = true;
  ctrl.prefix = definition.prefix ?? '';
  if (definition.tags) ctrl.tags = [...definition.tags];
  if (definition.authPolicy !== undefined) {
    const label = `controller "${target.name || '<Anonymous>'}"`;
    if (!isRouteAuthPolicy(definition.authPolicy)) {
      throw invalidAuthPolicyError(definition.authPolicy, label);
    }
    assignAuthPolicy(ctrl, definition.authPolicy, label);
  }
  if (definition.guards) ctrl.guards.push(...definition.guards);
  if (definition.interceptors) ctrl.interceptors.push(...definition.interceptors);
  if (definition.middlewares) ctrl.middlewares.push(...definition.middlewares);
  if (definition.filters) ctrl.filters.push(...definition.filters);
  if (definition.metadata) {
    ctrl.metadata ??= new Map();
    writeMetadataEntries(ctrl.metadata, definition.metadata);
  }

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
        route.params.push({
          index: i,
          source: p.source,
          key: p.key,
          customFn: p.customFn,
          customData: p.customData,
        });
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
    if (r.authPolicy !== undefined) {
      const label = `method "${String(r.handler)}"`;
      if (!isRouteAuthPolicy(r.authPolicy)) {
        throw invalidAuthPolicyError(r.authPolicy, label);
      }
      assignAuthPolicy(route, r.authPolicy, label);
    }
    if (r.endpoint) {
      route.doc = mergeRouteDoc(route.doc, r.endpoint);
    }
    if (r.returns) {
      route.doc = mergeRouteDoc(route.doc, { responses: r.returns });
    }
    if (r.metadata) {
      route.metadata ??= new Map();
      writeMetadataEntries(route.metadata, r.metadata);
    }
  }

  return target;
}

function freezeOrEmpty<T>(items: readonly T[]): readonly T[] {
  return items.length === 0 ? EMPTY_ARRAY : Object.freeze([...items]);
}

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
  chain.reverse();

  let prefix = '';
  const guards: GuardInput[] = [];
  const interceptors: InterceptorInput[] = [];
  const middlewares: MiddlewareFn[] = [];
  const filters: FilterInput[] = [];
  let tags: string[] | undefined;
  let authPolicy: RouteAuthPolicy | undefined;
  let ctrlMetadata: Map<string | symbol, unknown> | undefined;
  const mergedRoutes = new Map<string | symbol, MutableRouteMeta>();

  for (const m of chain) {
    if (m.prefix !== undefined) prefix = m.prefix;
    if (m.guards.length > 0) guards.push(...m.guards);
    if (m.interceptors.length > 0) interceptors.push(...m.interceptors);
    if (m.middlewares.length > 0) middlewares.push(...m.middlewares);
    if (m.filters.length > 0) filters.unshift(...m.filters);
    if (m.tags) tags = mergeTags(tags, m.tags) as string[];
    if (m.authPolicy !== undefined) authPolicy = m.authPolicy;
    if (m.metadata && m.metadata.size > 0) {
      ctrlMetadata ??= new Map();
      for (const [k, v] of m.metadata) ctrlMetadata.set(k, v);
    }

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
          authPolicy: r.authPolicy,
          doc: r.doc,
          metadata: r.metadata ? new Map(r.metadata) : undefined,
        });
      } else {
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
        if (r.authPolicy !== undefined) prev.authPolicy = r.authPolicy;
        if (r.doc) prev.doc = mergeRouteDoc(prev.doc, r.doc);
        if (r.metadata && r.metadata.size > 0) {
          prev.metadata ??= new Map();
          for (const [k, v] of r.metadata) prev.metadata.set(k, v);
        }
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
        ...(r.authPolicy !== undefined ? { authPolicy: r.authPolicy } : {}),
        doc: mergedDoc ? Object.freeze(mergedDoc) : undefined,
        metadata: r.metadata && r.metadata.size > 0 ? Object.freeze(r.metadata) : undefined,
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
    ...(authPolicy !== undefined ? { authPolicy } : {}),
    metadata: ctrlMetadata && ctrlMetadata.size > 0 ? Object.freeze(ctrlMetadata) : undefined,
  });
}

export function getModuleMetadata(target: Constructor): ModuleMetadata | undefined {
  return moduleStore.get(target);
}

export function getCatchErrors(target: object): readonly ErrorConstructor[] {
  return catchStore.get(target) ?? EMPTY_ARRAY;
}
