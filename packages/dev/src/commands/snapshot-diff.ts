import { resolve } from 'node:path';
import { StageEffects } from '@nextrush/types';
import { isAuthPolicyPreserved, isRouteAuthPolicy } from '@nextrush/shared/metadata';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isRecord } from '../utils/guards.js';
import { errnoCode, readRegularFileBounded, type RegularFileResult } from '../utils/regular-file.js';

interface RouteStageLike {
  readonly name?: string;
  readonly kindName?: string;
  readonly kind?: number;
  readonly effects?: number;
  readonly securityCapabilities?: readonly string[];
}

interface RouteLike {
  readonly method: string;
  readonly path: string;
  readonly handler?: string;
  readonly mountPrefix?: string;
  readonly provenance?: string;
  readonly middleware?: readonly string[];
  readonly schemas?: unknown;
  readonly metadata?: unknown;
  readonly origin?: unknown;
  readonly executionTier?: string;
  readonly authPolicy?: string;
  readonly effects?: number;
  readonly securityCapabilities?: readonly string[];
  readonly params?: readonly unknown[];
  readonly routeSemanticHash?: string;
  readonly stages?: readonly RouteStageLike[];
}

interface MountLike {
  readonly prefix: string;
}

interface MiddlewareLike {
  readonly name: string;
}

interface CheckLike {
  readonly code: string;
}

interface SplitHashes {
  readonly hashAlgorithm?: string;
  readonly apiHash?: string;
  readonly topologyHash?: string;
  readonly securityHash?: string;
  readonly modelHash?: string;
  readonly semanticHash?: string;
  readonly planHash?: string;
}

interface SnapshotData {
  readonly model: {
    readonly hash?: string;
    readonly hashes?: SplitHashes;
    readonly rawHashes?: readonly string[];
    readonly routes: readonly RouteLike[];
    readonly mounts: readonly MountLike[];
    readonly middleware: readonly MiddlewareLike[];
    readonly di?: {
      readonly modules?: readonly { readonly name?: string }[];
      readonly providers?: readonly { readonly token?: string; readonly name?: string }[];
      readonly controllers?: readonly { readonly name?: string }[];
    };
  };
  readonly doctor?: {
    readonly status?: string;
    readonly checks?: readonly CheckLike[];
  };
}

export type SemanticDeltaCategory =
  | 'breaking'
  | 'security-weakened'
  | 'perf-tier-regression'
  | 'non-breaking';

export interface SemanticDeltaEntry {
  readonly category: SemanticDeltaCategory;
  readonly route: string;
  readonly reason: string;
  readonly detail?: Record<string, unknown>;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const FNV1A_HEX_RE = /^[0-9a-f]{8}$/;
const HASH_FIELDS = [
  'apiHash',
  'topologyHash',
  'securityHash',
  'modelHash',
  'semanticHash',
  'planHash',
] as const;

const SECURITY_WEAKENED_EFFECTS = [
  { bit: StageEffects.ENFORCES_AUTHN, name: 'ENFORCES_AUTHN' },
  { bit: StageEffects.ENFORCES_AUTHZ, name: 'ENFORCES_AUTHZ' },
  { bit: StageEffects.VALIDATES_INPUT, name: 'VALIDATES_INPUT' },
  { bit: StageEffects.RATE_LIMITS, name: 'RATE_LIMITS' },
] as const;

const AUTH_BREAKING_EFFECTS = [
  { bit: StageEffects.ENFORCES_AUTHN, name: 'ENFORCES_AUTHN' },
  { bit: StageEffects.ENFORCES_AUTHZ, name: 'ENFORCES_AUTHZ' },
] as const;

const TIER_RANK: Readonly<Record<string, number>> = {
  'route-first-lean': 0,
  'tier1-direct': 1,
  'tier1-onion': 2,
};

function isLegacyFnvSnapshot(snap: SnapshotData): boolean {
  const hashes = snap.model.hashes;
  const hashFieldValues: string[] = [];
  if (hashes !== undefined) {
    for (const field of HASH_FIELDS) {
      const value = hashes[field];
      if (typeof value === 'string') hashFieldValues.push(value);
    }
  }
  const allValues = [
    ...(snap.model.rawHashes ?? []),
    ...hashFieldValues,
    ...(typeof snap.model.hash === 'string' ? [snap.model.hash] : []),
  ];
  if (allValues.some((value) => FNV1A_HEX_RE.test(value))) return true;
  if (hashes === undefined) return false;
  if (hashes.hashAlgorithm !== 'sha256') return true;
  return hashFieldValues.some((value) => !SHA256_HEX_RE.test(value));
}

function unwrapSnapshot(parsed: unknown): SnapshotData | undefined {
  if (!isRecord(parsed)) return undefined;
  const candidate =
    parsed.schema === 'nextrush.cli.v1' && parsed.ok === true && isRecord(parsed.data)
      ? parsed.data
      : parsed;
  if (!isRecord(candidate)) return undefined;
  const model = isRecord(candidate.model) ? candidate.model : candidate;
  if (!Array.isArray(model.routes) || !Array.isArray(model.mounts) || !Array.isArray(model.middleware)) {
    return undefined;
  }
  const rawHashes = isRecord(model.hashes) ? model.hashes : undefined;
  const rawHashValues: string[] = [];
  if (rawHashes !== undefined) {
    for (const [key, value] of Object.entries(rawHashes)) {
      if (key !== 'hashAlgorithm' && typeof value === 'string') rawHashValues.push(value);
    }
  }
  if (typeof model.hash === 'string') rawHashValues.push(model.hash);
  if (typeof model.modelHash === 'string') rawHashValues.push(model.modelHash);
  const hashes: SplitHashes | undefined =
    rawHashes !== undefined
      ? {
          ...(typeof rawHashes.hashAlgorithm === 'string' ? { hashAlgorithm: rawHashes.hashAlgorithm } : {}),
          ...(typeof rawHashes.apiHash === 'string' ? { apiHash: rawHashes.apiHash } : {}),
          ...(typeof rawHashes.topologyHash === 'string' ? { topologyHash: rawHashes.topologyHash } : {}),
          ...(typeof rawHashes.securityHash === 'string' ? { securityHash: rawHashes.securityHash } : {}),
          ...(typeof rawHashes.modelHash === 'string' ? { modelHash: rawHashes.modelHash } : {}),
          ...(typeof rawHashes.semanticHash === 'string' ? { semanticHash: rawHashes.semanticHash } : {}),
          ...(typeof rawHashes.planHash === 'string' ? { planHash: rawHashes.planHash } : {}),
        }
      : undefined;
  return {
    model: {
      hash:
        hashes?.modelHash ??
        (isRecord(model.hashes) && typeof model.hashes.model === 'string'
          ? model.hashes.model
          : typeof model.modelHash === 'string'
            ? model.modelHash
            : typeof model.hash === 'string'
              ? model.hash
              : undefined),
      ...(hashes !== undefined ? { hashes } : {}),
      ...(rawHashValues.length > 0 ? { rawHashes: rawHashValues } : {}),
      routes: model.routes.filter(
        (r): r is RouteLike => isRecord(r) && typeof r.method === 'string' && typeof r.path === 'string',
      ),
      mounts: model.mounts.filter((m): m is MountLike => isRecord(m) && typeof m.prefix === 'string'),
      middleware: model.middleware.filter((m): m is MiddlewareLike => isRecord(m) && typeof m.name === 'string'),
      di: isRecord(model.di) ? model.di : undefined,
    },
    doctor: isRecord(candidate.doctor) ? candidate.doctor : undefined,
  };
}

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;

function loadSnapshot(filePath: string, cwd: string): SnapshotData | CliErrorEnvelope {
  const abs = resolve(cwd, filePath);
  let read: RegularFileResult;
  try {
    read = readRegularFileBounded(abs, { maxBytes: MAX_SNAPSHOT_BYTES });
  } catch (err) {
    if (errnoCode(err) === 'ENOENT') {
      return cliError('NR_SNAPSHOT_NOT_FOUND', `Snapshot file not found: ${filePath}`, {
        status: 404,
        fix: 'Pass two existing snapshot JSON paths produced by `nextrush snapshot`.',
      });
    }
    throw err;
  }
  if (!read.ok) {
    if (read.reason === 'not-regular') {
      return cliError('NR_SNAPSHOT_INVALID', `Snapshot path is not a regular file: ${filePath}`, {
        status: 400,
        fix: 'Pass regular snapshot JSON files produced by `nextrush snapshot`.',
      });
    }
    return cliError('NR_SNAPSHOT_INVALID', `Snapshot file (${String(read.size)} bytes) exceeds 16 MiB limit: ${filePath}`, {
      status: 413,
      fix: 'Pass a snapshot JSON file smaller than 16 MiB.',
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
  } catch {
    return cliError('NR_SNAPSHOT_INVALID', `Snapshot file is not valid JSON: ${filePath}`, {
      status: 422,
      fix: 'Generate valid snapshot JSON with `nextrush snapshot > snapshot.json`.',
    });
  }
  const snap = unwrapSnapshot(parsed);
  if (snap === undefined) {
    return cliError('NR_SNAPSHOT_INVALID', `File does not contain a NextRush model snapshot: ${filePath}`, {
      status: 422,
      fix: 'Pass JSON produced by `nextrush snapshot` or `buildApplicationModel()`.',
    });
  }
  if (isLegacyFnvSnapshot(snap)) {
    return cliError(
      'NR_SNAPSHOT_UNSUPPORTED_VERSION',
      `Snapshot "${filePath}" uses a legacy pre-RFC-060 FNV-1a hash format and cannot be diffed against SHA-256 snapshots.`,
      {
        status: 400,
        fix: `Regenerate baseline snapshot with: nextrush snapshot <entry> > ${filePath}`,
      },
    );
  }
  return snap;
}

function isErrorEnvelope(value: SnapshotData | CliErrorEnvelope): value is CliErrorEnvelope {
  return 'schema' in value;
}

function setDiff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const bSet = new Set(before);
  const aSet = new Set(after);
  return {
    added: [...aSet].filter((x) => !bSet.has(x)).sort(),
    removed: [...bSet].filter((x) => !aSet.has(x)).sort(),
  };
}

function diNames(
  di: SnapshotData['model']['di'],
  key: 'modules' | 'providers' | 'controllers',
): string[] {
  const list = di?.[key];
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (!isRecord(item)) return '';
      if (typeof item.token === 'string') return item.token;
      if (typeof item.name === 'string') return item.name;
      return '';
    })
    .filter((name) => name.length > 0);
}

function stableJson(value: unknown, seen = new WeakSet<object>()): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (seen.has(value)) return '"[Circular]"';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = new Array<string>(value.length);
      for (let i = 0; i < value.length; i++) {
        items[i] = stableJson(value[i], seen);
      }
      return `[${items.join(',')}]`;
    }
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    const entries: string[] = [];
    for (const k of keys) {
      const v = rec[k];
      if (v === undefined) continue;
      entries.push(`${JSON.stringify(k)}:${stableJson(v, seen)}`);
    }
    return `{${entries.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

function routeKey(route: RouteLike): string {
  return `${route.method.toUpperCase()} ${route.path}`;
}

function paramName(param: unknown): string | undefined {
  if (!isRecord(param)) return undefined;
  return typeof param.name === 'string' ? param.name : undefined;
}

function paramConstraint(param: unknown): string | undefined {
  if (!isRecord(param)) return undefined;
  const constraint = param.constraint;
  if (constraint === undefined || constraint === null) return undefined;
  return stableJson(constraint);
}

function paramEntries(route: string, prev: readonly unknown[], next: readonly unknown[]): SemanticDeltaEntry[] {
  const entries: SemanticDeltaEntry[] = [];
  const prevByName = new Map<string, unknown>();
  for (const param of prev) {
    const name = paramName(param);
    if (name !== undefined) prevByName.set(name, param);
  }
  const seen = new Set<string>();
  for (let index = 0; index < next.length; index++) {
    const nextParam = next[index];
    const explicitName = paramName(nextParam);
    const name = explicitName ?? `#${String(index)}`;
    seen.add(name);
    const prevParam =
      explicitName !== undefined
        ? prevByName.get(explicitName)
        : prev[index] !== undefined && paramName(prev[index]) === undefined
          ? prev[index]
          : undefined;
    if (prevParam === undefined) {
      entries.push({
        category: 'breaking',
        route,
        reason: `parameter "${name}" was added`,
        detail: { param: name },
      });
      continue;
    }
    const prevConstraint = paramConstraint(prevParam);
    const nextConstraint = paramConstraint(nextParam);
    if (prevConstraint === nextConstraint) continue;
    if (prevConstraint === undefined) {
      entries.push({
        category: 'breaking',
        route,
        reason: `parameter "${name}" constraint narrowed`,
        detail: { param: name, before: null, after: nextConstraint ?? null },
      });
    } else if (nextConstraint === undefined) {
      entries.push({
        category: 'non-breaking',
        route,
        reason: `parameter "${name}" constraint relaxed`,
        detail: { param: name, before: prevConstraint, after: null },
      });
    } else {
      entries.push({
        category: 'breaking',
        route,
        reason: `parameter "${name}" constraint changed`,
        detail: { param: name, before: prevConstraint, after: nextConstraint },
      });
    }
  }
  for (const name of prevByName.keys()) {
    if (seen.has(name)) continue;
    entries.push({
      category: 'breaking',
      route,
      reason: `parameter "${name}" was removed`,
      detail: { param: name },
    });
  }
  return entries;
}

function authPolicyEntries(route: string, prev: string | undefined, next: string | undefined): SemanticDeltaEntry[] {
  if (prev === next) return [];
  if (next === undefined) {
    if (prev === undefined) return [];
    return [
      {
        category: 'security-weakened',
        route,
        reason: `authPolicy removed (was ${prev})`,
        detail: { before: prev, after: null },
      },
    ];
  }
  if (prev === undefined || prev === 'public') {
    if (next === 'public') return [];
    return [
      {
        category: 'breaking',
        route,
        reason: `auth policy tightened from ${prev ?? 'unset'} to ${next}`,
        detail: { before: prev ?? null, after: next },
      },
    ];
  }
  if (next === 'public') {
    return [
      {
        category: 'security-weakened',
        route,
        reason: `auth policy weakened from ${prev} to public`,
        detail: { before: prev, after: next },
      },
    ];
  }
  if (isRouteAuthPolicy(prev) && isRouteAuthPolicy(next) && isAuthPolicyPreserved(prev, next)) {
    return [];
  }
  return [
    {
      category: 'security-weakened',
      route,
      reason: `auth policy changed incompatibly from ${prev} to ${next}`,
      detail: { before: prev, after: next },
    },
  ];
}

function collectRouteCapabilities(route: RouteLike): Set<string> {
  const caps = new Set<string>();
  if (Array.isArray(route.securityCapabilities)) {
    for (const cap of route.securityCapabilities) {
      if (typeof cap === 'string' && cap.length > 0) caps.add(cap);
    }
  }
  for (const stage of route.stages ?? []) {
    if (!Array.isArray(stage.securityCapabilities)) continue;
    for (const cap of stage.securityCapabilities) {
      if (typeof cap === 'string' && cap.length > 0) caps.add(cap);
    }
  }
  return caps;
}

function effectEntries(route: string, prev: RouteLike, next: RouteLike): SemanticDeltaEntry[] {
  const entries: SemanticDeltaEntry[] = [];
  const prevEffects = typeof prev.effects === 'number' ? prev.effects : 0;
  const nextEffects = typeof next.effects === 'number' ? next.effects : 0;
  for (const effect of SECURITY_WEAKENED_EFFECTS) {
    if ((prevEffects & effect.bit) !== 0 && (nextEffects & effect.bit) === 0) {
      entries.push({
        category: 'security-weakened',
        route,
        reason: `removed ${effect.name} effect`,
        detail: { effect: effect.name, bit: effect.bit },
      });
    }
  }
  const prevCaps = collectRouteCapabilities(prev);
  const nextCaps = collectRouteCapabilities(next);
  for (const capability of prevCaps) {
    if (!nextCaps.has(capability)) {
      entries.push({
        category: 'security-weakened',
        route,
        reason: `removed ${capability} security capability`,
        detail: { capability },
      });
    }
  }
  const prevPolicy = prev.authPolicy;
  const nextPolicy = next.authPolicy;
  if (prevPolicy === nextPolicy && (prevPolicy === 'public' || prevPolicy === undefined)) {
    for (const effect of AUTH_BREAKING_EFFECTS) {
      if ((prevEffects & effect.bit) === 0 && (nextEffects & effect.bit) !== 0) {
        entries.push({
          category: 'breaking',
          route,
          reason: `added ${effect.name} requirement`,
          detail: { effect: effect.name, bit: effect.bit },
        });
      }
    }
  } else if (
    prevPolicy === nextPolicy &&
    prevPolicy === 'authenticated' &&
    (prevEffects & StageEffects.ENFORCES_AUTHZ) === 0 &&
    (nextEffects & StageEffects.ENFORCES_AUTHZ) !== 0
  ) {
    entries.push({
      category: 'breaking',
      route,
      reason: 'added ENFORCES_AUTHZ requirement',
      detail: { effect: 'ENFORCES_AUTHZ', bit: StageEffects.ENFORCES_AUTHZ },
    });
  }
  return entries;
}

function stageKey(stage: RouteStageLike): string {
  const kind = stage.kindName ?? (typeof stage.kind === 'number' ? String(stage.kind) : '');
  return `${kind}:${stage.name ?? ''}`;
}

function blockingStages(prev: RouteLike, next: RouteLike): string[] {
  const prevKeys = new Set((prev.stages ?? []).map(stageKey));
  const added = (next.stages ?? []).filter((stage) => !prevKeys.has(stageKey(stage)));
  const onion = added
    .filter((stage) => stage.kindName === 'ONION' || stage.kind === 0)
    .map((stage) => stage.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  if (onion.length > 0) return [...new Set(onion)];
  const names = added
    .map((stage) => stage.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  const prevMiddleware = new Set(prev.middleware ?? []);
  const addedMiddleware = (next.middleware ?? []).filter((name) => !prevMiddleware.has(name));
  return [...new Set([...names, ...addedMiddleware])];
}

function perfEntries(route: string, prev: RouteLike, next: RouteLike): SemanticDeltaEntry[] {
  const from = prev.executionTier;
  const to = next.executionTier;
  if (typeof from !== 'string' || typeof to !== 'string') return [];
  const fromRank = TIER_RANK[from];
  const toRank = TIER_RANK[to];
  if (fromRank === undefined || toRank === undefined || toRank <= fromRank) return [];
  const stages = blockingStages(prev, next);
  const suffix = stages.length > 0 ? ` due to newly added blocking stage(s): ${stages.join(', ')}` : '';
  return [
    {
      category: 'perf-tier-regression',
      route,
      reason: `execution tier regressed from ${from} to ${to}${suffix}`,
      detail: { from, to, blockingStages: stages },
    },
  ];
}

function metadataEntries(route: string, prev: RouteLike, next: RouteLike): SemanticDeltaEntry[] {
  const metadataChanged = stableJson(prev.metadata ?? null) !== stableJson(next.metadata ?? null);
  const originChanged = stableJson(prev.origin ?? null) !== stableJson(next.origin ?? null);
  if (!metadataChanged && !originChanged) return [];
  const changes = [metadataChanged ? 'metadata' : undefined, originChanged ? 'origin' : undefined].filter(
    (name): name is string => name !== undefined,
  );
  return [
    {
      category: 'non-breaking',
      route,
      reason: `route ${changes.join(' and ')} changed`,
      detail: { changes },
    },
  ];
}

function classifyRoute(prev: RouteLike, next: RouteLike, route: string, changes: readonly string[]): SemanticDeltaEntry[] {
  const entries: SemanticDeltaEntry[] = [];
  entries.push(...paramEntries(route, prev.params ?? [], next.params ?? []));
  entries.push(...authPolicyEntries(route, prev.authPolicy, next.authPolicy));
  entries.push(...effectEntries(route, prev, next));
  entries.push(...perfEntries(route, prev, next));
  const severe = entries.some((entry) => entry.category !== 'non-breaking');
  if (!severe) {
    const prevEffects = typeof prev.effects === 'number' ? prev.effects : 0;
    const nextEffects = typeof next.effects === 'number' ? next.effects : 0;
    if ((prevEffects & StageEffects.HARDENS_HTTP) === 0 && (nextEffects & StageEffects.HARDENS_HTTP) !== 0) {
      entries.push({
        category: 'non-breaking',
        route,
        reason: 'added HARDENS_HTTP effect',
        detail: {
          effect: 'HARDENS_HTTP',
          bit: StageEffects.HARDENS_HTTP,
        },
      });
    }
    entries.push(...metadataEntries(route, prev, next));
  }
  if (entries.length === 0 && changes.length > 0) {
    entries.push({
      category: 'non-breaking',
      route,
      reason: `route changed: ${changes.join(', ')}`,
      detail: { changes },
    });
  }
  return entries;
}

function summarize(deltas: readonly SemanticDeltaEntry[]): {
  breaking: number;
  securityWeakened: number;
  perfTierRegressions: number;
  nonBreaking: number;
} {
  let breaking = 0;
  let securityWeakened = 0;
  let perfTierRegressions = 0;
  let nonBreaking = 0;
  for (const entry of deltas) {
    if (entry.category === 'breaking') breaking++;
    else if (entry.category === 'security-weakened') securityWeakened++;
    else if (entry.category === 'perf-tier-regression') perfTierRegressions++;
    else nonBreaking++;
  }
  return { breaking, securityWeakened, perfTierRegressions, nonBreaking };
}

export function diffSnapshotFiles(beforeFile: string, afterFile: string, cwd: string): AxOutcome {
  const before = loadSnapshot(beforeFile, cwd);
  if (isErrorEnvelope(before)) return fail('diff', before);
  const after = loadSnapshot(afterFile, cwd);
  if (isErrorEnvelope(after)) return fail('diff', after);

  const beforeRoutes = new Map<string, RouteLike>();
  for (const r of before.model.routes) beforeRoutes.set(routeKey(r), r);
  const afterRoutes = new Map<string, RouteLike>();
  for (const r of after.model.routes) afterRoutes.set(routeKey(r), r);

  const routesAdded = [...afterRoutes.keys()].filter((k) => !beforeRoutes.has(k)).sort();
  const routesRemoved = [...beforeRoutes.keys()].filter((k) => !afterRoutes.has(k)).sort();
  const routesChanged: { readonly route: string; readonly changes: readonly string[] }[] = [];
  const deltas: SemanticDeltaEntry[] = [];

  for (const key of routesRemoved) {
    deltas.push({ category: 'breaking', route: key, reason: 'route removed' });
  }
  for (const key of routesAdded) {
    deltas.push({ category: 'non-breaking', route: key, reason: 'route added' });
  }

  for (const key of [...beforeRoutes.keys()].sort()) {
    const prev = beforeRoutes.get(key);
    const next = afterRoutes.get(key);
    if (prev === undefined || next === undefined) continue;
    const changes: string[] = [];
    if ((prev.handler ?? '') !== (next.handler ?? '')) changes.push('handler');
    if ((prev.mountPrefix ?? '') !== (next.mountPrefix ?? '')) changes.push('mountPrefix');
    if ((prev.provenance ?? '') !== (next.provenance ?? '')) changes.push('provenance');
    if (JSON.stringify(prev.middleware ?? []) !== JSON.stringify(next.middleware ?? [])) {
      changes.push('middleware');
    }
    if (stableJson(prev.schemas ?? null) !== stableJson(next.schemas ?? null)) {
      changes.push('schemas');
    }
    if (stableJson(prev.metadata ?? null) !== stableJson(next.metadata ?? null)) {
      changes.push('metadata');
    }
    if (stableJson(prev.origin ?? null) !== stableJson(next.origin ?? null)) {
      changes.push('origin');
    }
    if ((prev.executionTier ?? '') !== (next.executionTier ?? '')) changes.push('executionTier');
    if ((prev.authPolicy ?? '') !== (next.authPolicy ?? '')) changes.push('authPolicy');
    if ((prev.effects ?? 0) !== (next.effects ?? 0)) changes.push('effects');
    if (stableJson(prev.securityCapabilities ?? []) !== stableJson(next.securityCapabilities ?? [])) {
      changes.push('securityCapabilities');
    }
    if (stableJson(prev.params ?? []) !== stableJson(next.params ?? [])) changes.push('params');
    if ((prev.routeSemanticHash ?? '') !== (next.routeSemanticHash ?? '')) changes.push('routeSemanticHash');
    if (stableJson(prev.stages ?? []) !== stableJson(next.stages ?? [])) changes.push('stages');
    if (changes.length > 0) {
      routesChanged.push({ route: key, changes });
      deltas.push(...classifyRoute(prev, next, key, changes));
    }
  }

  const mounts = setDiff(
    before.model.mounts.map((m) => m.prefix),
    after.model.mounts.map((m) => m.prefix),
  );
  const beforeMw = before.model.middleware.map((m) => m.name);
  const afterMw = after.model.middleware.map((m) => m.name);
  const mwDiff = setDiff(beforeMw, afterMw);
  const mwReordered =
    mwDiff.added.length === 0 &&
    mwDiff.removed.length === 0 &&
    JSON.stringify(beforeMw) !== JSON.stringify(afterMw);

  const modules = setDiff(diNames(before.model.di, 'modules'), diNames(after.model.di, 'modules'));
  const providers = setDiff(diNames(before.model.di, 'providers'), diNames(after.model.di, 'providers'));
  const controllers = setDiff(diNames(before.model.di, 'controllers'), diNames(after.model.di, 'controllers'));

  const doctorChecks = setDiff(
    (before.doctor?.checks ?? []).map((c) => c.code),
    (after.doctor?.checks ?? []).map((c) => c.code),
  );

  const changed =
    routesAdded.length > 0 ||
    routesRemoved.length > 0 ||
    routesChanged.length > 0 ||
    mounts.added.length > 0 ||
    mounts.removed.length > 0 ||
    mwDiff.added.length > 0 ||
    mwDiff.removed.length > 0 ||
    mwReordered ||
    modules.added.length > 0 ||
    modules.removed.length > 0 ||
    providers.added.length > 0 ||
    providers.removed.length > 0 ||
    controllers.added.length > 0 ||
    controllers.removed.length > 0 ||
    doctorChecks.added.length > 0 ||
    doctorChecks.removed.length > 0 ||
    (before.doctor?.status ?? '') !== (after.doctor?.status ?? '');

  const bH = before.model.hashes;
  const aH = after.model.hashes;
  const hashDiff =
    bH !== undefined || aH !== undefined
      ? {
          hashAlgorithm: 'sha256' as const,
          apiChanged: (bH?.apiHash ?? null) !== (aH?.apiHash ?? null),
          topologyChanged: (bH?.topologyHash ?? null) !== (aH?.topologyHash ?? null),
          securityChanged: (bH?.securityHash ?? null) !== (aH?.securityHash ?? null),
          modelChanged: (bH?.modelHash ?? before.model.hash ?? null) !== (aH?.modelHash ?? after.model.hash ?? null),
          semanticChanged: (bH?.semanticHash ?? null) !== (aH?.semanticHash ?? null),
          planChanged: (bH?.planHash ?? null) !== (aH?.planHash ?? null),
          before: bH ?? null,
          after: aH ?? null,
        }
      : undefined;

  return succeed('diff', {
    schema: 'nextrush.diff.v1',
    mode: 'snapshot',
    changed,
    ...(hashDiff !== undefined ? { hashes: hashDiff } : {}),
    deltas,
    summary: summarize(deltas),
    before: {
      file: beforeFile,
      hash: before.model.hash ?? null,
      routes: before.model.routes.length,
      mounts: before.model.mounts.length,
      middleware: before.model.middleware.length,
      doctorStatus: before.doctor?.status ?? null,
    },
    after: {
      file: afterFile,
      hash: after.model.hash ?? null,
      routes: after.model.routes.length,
      mounts: after.model.mounts.length,
      middleware: after.model.middleware.length,
      doctorStatus: after.doctor?.status ?? null,
    },
    routes: {
      added: routesAdded,
      removed: routesRemoved,
      changed: routesChanged,
    },
    mounts,
    middleware: {
      added: mwDiff.added,
      removed: mwDiff.removed,
      reordered: mwReordered,
    },
    di: {
      modulesAdded: modules.added,
      modulesRemoved: modules.removed,
      providersAdded: providers.added,
      providersRemoved: providers.removed,
      controllersAdded: controllers.added,
      controllersRemoved: controllers.removed,
    },
    doctor: {
      checksAdded: doctorChecks.added,
      checksRemoved: doctorChecks.removed,
    },
  });
}
