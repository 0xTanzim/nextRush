import type { CompiledContainer } from '@nextrush/di';
import type { TelemetryObserver } from '@nextrush/types';
import type {
  ControllerMetadata,
  FilterInput,
  GuardInput,
  InterceptorInput,
  MiddlewareFn,
  RouteDocMetadata,
  RouteMetadata,
  ValidateOptions,
} from './types.js';

export interface CompileRouteInput {
  readonly controllerMeta: ControllerMetadata;
  readonly route: RouteMetadata;
  readonly compiled: CompiledContainer;
  readonly appGuards: readonly GuardInput[];
  readonly appInterceptors: readonly InterceptorInput[];
  readonly appMiddlewares: readonly MiddlewareFn[];
  readonly appFilters: readonly FilterInput[];
  readonly globalPrefix: string;
  readonly validationOptions?: ValidateOptions | undefined;
  readonly moduleName?: string | undefined;
  readonly telemetryObserver?: TelemetryObserver | undefined;
  readonly isCompilableHost?: boolean | undefined;
}

export function buildRouteDocMetadata(
  controllerMeta: ControllerMetadata,
  route: RouteMetadata,
): RouteDocMetadata | undefined {
  let reqBody = route.doc?.request?.body;
  let reqQuery = route.doc?.request?.query;
  let reqParams = route.doc?.request?.params;
  let reqHeaders = route.doc?.request?.headers;

  for (const v of route.validations) {
    if (v.spec.body) reqBody = v.spec.body;
    if (v.spec.query) reqQuery = v.spec.query;
    if (v.spec.params) reqParams = v.spec.params;
    if (v.spec.headers) reqHeaders = v.spec.headers;
  }

  let mergedTags = route.doc?.tags;
  if (controllerMeta.tags && controllerMeta.tags.length > 0) {
    if (!mergedTags || mergedTags.length === 0) {
      mergedTags = controllerMeta.tags;
    } else {
      const seen = new Set(controllerMeta.tags);
      const combined = [...controllerMeta.tags];
      for (const t of mergedTags) {
        if (!seen.has(t)) {
          seen.add(t);
          combined.push(t);
        }
      }
      mergedTags = Object.freeze(combined);
    }
  }

  const hasRequest = Boolean(reqBody ?? reqQuery ?? reqParams ?? reqHeaders);
  const statusCode = route.statusCode ?? route.doc?.statusCode;
  const authPolicy = route.authPolicy ?? route.doc?.authPolicy ?? controllerMeta.authPolicy;
  if (!route.doc && !hasRequest && !mergedTags && statusCode === undefined && authPolicy === undefined) {
    return undefined;
  }

  return Object.freeze({
    ...route.doc,
    ...(mergedTags ? { tags: mergedTags } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(authPolicy !== undefined ? { authPolicy } : {}),
    request: hasRequest
      ? Object.freeze({
          ...(reqBody ? { body: reqBody } : {}),
          ...(reqQuery ? { query: reqQuery } : {}),
          ...(reqParams ? { params: reqParams } : {}),
          ...(reqHeaders ? { headers: reqHeaders } : {}),
        })
      : undefined,
  });
}
