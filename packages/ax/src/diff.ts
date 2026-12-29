import { canonicalJson } from './semantic-projection';
import type { ApplicationModel, ModelHashes } from './types';

export type ModelHashKey = Exclude<keyof ModelHashes, 'hashAlgorithm'>;

export interface RouteDiffSummary {
  readonly method: string;
  readonly path: string;
  readonly mountPrefix?: string;
  readonly authPolicy?: string;
  readonly effectNames?: readonly string[];
}

export interface RouteModificationDiff {
  readonly method: string;
  readonly path: string;
  readonly mountPrefix?: string;
  readonly changedFields: readonly string[];
}

export interface ModelDiffReport {
  readonly schema: 'nextrush.model-diff.v1';
  readonly changed: boolean;
  readonly changedHashes: readonly ModelHashKey[];
  readonly addedRoutes: readonly RouteDiffSummary[];
  readonly removedRoutes: readonly RouteDiffSummary[];
  readonly modifiedRoutes: readonly RouteModificationDiff[];
}

const HASH_KEYS: readonly ModelHashKey[] = [
  'semanticHash',
  'planHash',
  'apiHash',
  'topologyHash',
  'securityHash',
  'modelHash',
];

function routeKey(route: ApplicationModel['routes'][number]): string {
  return `${route.method}\u0000${route.path}\u0000${route.mountPrefix ?? ''}`;
}

function toSummary(route: ApplicationModel['routes'][number]): RouteDiffSummary {
  return {
    method: route.method,
    path: route.path,
    ...(route.mountPrefix !== undefined ? { mountPrefix: route.mountPrefix } : {}),
    ...(route.authPolicy !== undefined ? { authPolicy: route.authPolicy } : {}),
    ...(route.effectNames !== undefined ? { effectNames: route.effectNames } : {}),
  };
}

function routeChangedFields(
  before: ApplicationModel['routes'][number],
  after: ApplicationModel['routes'][number],
): string[] {
  const fields: string[] = [];
  if (before.authPolicy !== after.authPolicy) fields.push('authPolicy');
  if (before.effects !== after.effects) fields.push('effects');
  if (before.executionTier !== after.executionTier) fields.push('executionTier');
  if (before.routeSemanticHash !== after.routeSemanticHash) fields.push('routeSemanticHash');
  if (canonicalJson(before.securityCapabilities ?? []) !== canonicalJson(after.securityCapabilities ?? [])) {
    fields.push('securityCapabilities');
  }
  if (canonicalJson(before.middleware) !== canonicalJson(after.middleware)) {
    fields.push('middleware');
  }
  if (canonicalJson(before.schemas ?? null) !== canonicalJson(after.schemas ?? null)) {
    fields.push('schemas');
  }
  return fields;
}

export function diffModels(before: ApplicationModel, after: ApplicationModel): ModelDiffReport {
  const changedHashes = HASH_KEYS.filter((k) => before.hashes[k] !== after.hashes[k]);

  const beforeMap = new Map<string, ApplicationModel['routes'][number]>();
  for (const r of before.routes) beforeMap.set(routeKey(r), r);

  const afterMap = new Map<string, ApplicationModel['routes'][number]>();
  for (const r of after.routes) afterMap.set(routeKey(r), r);

  const addedRoutes: RouteDiffSummary[] = [];
  const removedRoutes: RouteDiffSummary[] = [];
  const modifiedRoutes: RouteModificationDiff[] = [];

  for (const [key, afterRoute] of afterMap) {
    const beforeRoute = beforeMap.get(key);
    if (beforeRoute === undefined) {
      addedRoutes.push(toSummary(afterRoute));
      continue;
    }
    const changedFields = routeChangedFields(beforeRoute, afterRoute);
    if (changedFields.length > 0) {
      modifiedRoutes.push({
        method: afterRoute.method,
        path: afterRoute.path,
        ...(afterRoute.mountPrefix !== undefined ? { mountPrefix: afterRoute.mountPrefix } : {}),
        changedFields,
      });
    }
  }

  for (const [key, beforeRoute] of beforeMap) {
    if (!afterMap.has(key)) {
      removedRoutes.push(toSummary(beforeRoute));
    }
  }

  const sortRoutes = <T extends { readonly method: string; readonly path: string }>(arr: T[]): T[] =>
    arr.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  sortRoutes(addedRoutes);
  sortRoutes(removedRoutes);
  sortRoutes(modifiedRoutes);

  return {
    schema: 'nextrush.model-diff.v1',
    changed:
      changedHashes.length > 0 ||
      addedRoutes.length > 0 ||
      removedRoutes.length > 0 ||
      modifiedRoutes.length > 0,
    changedHashes,
    addedRoutes,
    removedRoutes,
    modifiedRoutes,
  };
}
