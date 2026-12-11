import { resolve } from 'node:path';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isRecord } from '../utils/guards.js';
import { errnoCode, readRegularFileBounded, type RegularFileResult } from '../utils/regular-file.js';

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
  readonly apiHash?: string;
  readonly topologyHash?: string;
  readonly securityHash?: string;
  readonly modelHash?: string;
}

interface SnapshotData {
  readonly model: {
    readonly hash?: string;
    readonly hashes?: SplitHashes;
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
  const hashes: SplitHashes | undefined =
    rawHashes !== undefined
      ? {
          ...(typeof rawHashes.apiHash === 'string' ? { apiHash: rawHashes.apiHash } : {}),
          ...(typeof rawHashes.topologyHash === 'string' ? { topologyHash: rawHashes.topologyHash } : {}),
          ...(typeof rawHashes.securityHash === 'string' ? { securityHash: rawHashes.securityHash } : {}),
          ...(typeof rawHashes.modelHash === 'string' ? { modelHash: rawHashes.modelHash } : {}),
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

function stableJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  const entries: string[] = [];
  for (const k of keys) {
    const v = rec[k];
    if (v === undefined) continue;
    entries.push(`${JSON.stringify(k)}:${stableJson(v)}`);
  }
  return `{${entries.join(',')}}`;
}

function routeKey(route: RouteLike): string {
  return `${route.method.toUpperCase()} ${route.path}`;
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
    if (changes.length > 0) routesChanged.push({ route: key, changes });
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
          apiChanged: (bH?.apiHash ?? null) !== (aH?.apiHash ?? null),
          topologyChanged: (bH?.topologyHash ?? null) !== (aH?.topologyHash ?? null),
          securityChanged: (bH?.securityHash ?? null) !== (aH?.securityHash ?? null),
          modelChanged: (bH?.modelHash ?? before.model.hash ?? null) !== (aH?.modelHash ?? after.model.hash ?? null),
          before: bH ?? null,
          after: aH ?? null,
        }
      : undefined;

  return succeed('diff', {
    schema: 'nextrush.diff.v1',
    mode: 'snapshot',
    changed,
    ...(hashDiff !== undefined ? { hashes: hashDiff } : {}),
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
