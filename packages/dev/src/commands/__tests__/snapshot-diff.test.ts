import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diffSnapshotFiles, type SemanticDeltaEntry } from '../snapshot-diff.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nextrush-snapshot-diff-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);
const SHA_E = 'e'.repeat(64);
const SHA_F = 'f'.repeat(64);

type Snapshot = Record<string, unknown>;
interface DiffData {
  changed: boolean;
  deltas: SemanticDeltaEntry[];
  summary: {
    breaking: number;
    securityWeakened: number;
    perfTierRegressions: number;
    nonBreaking: number;
  };
  hashes?: {
    hashAlgorithm?: string;
    apiChanged: boolean;
    topologyChanged: boolean;
    securityChanged: boolean;
    modelChanged: boolean;
    semanticChanged: boolean;
    planChanged: boolean;
  };
  routes: {
    added: string[];
    removed: string[];
    changed: { route: string; changes: string[] }[];
  };
};

function splitHashes(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hashAlgorithm: 'sha256',
    apiHash: SHA_A,
    topologyHash: SHA_B,
    securityHash: SHA_C,
    modelHash: SHA_D,
    semanticHash: SHA_E,
    planHash: SHA_F,
    ...overrides,
  };
}

function snapshot(routes: readonly Record<string, unknown>[], overrides: Record<string, unknown> = {}): Snapshot {
  return {
    model: {
      hashes: splitHashes(),
      routes,
      mounts: [],
      middleware: [],
      ...overrides,
    },
  };
}

function route(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { method: 'GET', path: '/health', ...overrides };
}

function writeSnapshot(dir: string, name: string, snap: Snapshot): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(snap), 'utf8');
  return path;
}

function runDiff(before: Snapshot, after: Snapshot): ReturnType<typeof diffSnapshotFiles> {
  const dir = makeTempDir();
  const beforePath = writeSnapshot(dir, 'before.json', before);
  const afterPath = writeSnapshot(dir, 'after.json', after);
  return diffSnapshotFiles(beforePath, afterPath, dir);
}

function dataOf(outcome: ReturnType<typeof diffSnapshotFiles>): DiffData {
  expect(outcome.envelope.ok).toBe(true);
  if (!outcome.envelope.ok) throw new Error('expected a successful diff');
  return outcome.envelope.data as DiffData;
}

function entriesFor(data: DiffData, category: SemanticDeltaEntry['category'], routeKey: string): SemanticDeltaEntry[] {
  return data.deltas.filter((entry) => entry.category === category && entry.route === routeKey);
}

describe('snapshot diff legacy hash rejection', () => {
  it('rejects a legacy FNV-1a snapshot carrying an 8-character hash', () => {
    const before = snapshot([route()], {
      hashes: {
        apiHash: 'deadbeef',
        topologyHash: 'cafebabe',
        securityHash: 'deadbeef',
        modelHash: 'cafebabe',
      },
    });
    const outcome = runDiff(before, snapshot([route()]));

    expect(outcome.exitCode).toBe(1);
    expect(outcome.envelope.ok).toBe(false);
    if (outcome.envelope.ok) return;
    expect(outcome.envelope.error.code).toBe('NR_SNAPSHOT_UNSUPPORTED_VERSION');
    expect(outcome.envelope.error.status).toBe(400);
    expect(outcome.envelope.error.fix).toContain('nextrush snapshot');
  });

  it('rejects a snapshot that omits the sha256 hash algorithm marker', () => {
    const before = snapshot([route()], {
      hashes: {
        apiHash: SHA_A,
        topologyHash: SHA_B,
        securityHash: SHA_C,
        modelHash: SHA_D,
        semanticHash: SHA_E,
        planHash: SHA_F,
      },
    });
    const outcome = runDiff(before, snapshot([route()]));

    expect(outcome.exitCode).toBe(1);
    expect(outcome.envelope.ok).toBe(false);
    if (outcome.envelope.ok) return;
    expect(outcome.envelope.error.code).toBe('NR_SNAPSHOT_UNSUPPORTED_VERSION');
    expect(outcome.envelope.error.status).toBe(400);
  });
});

describe('snapshot diff breaking changes', () => {
  it('classifies a removed route as breaking', () => {
    const data = dataOf(runDiff(snapshot([route()]), snapshot([route(), route({ path: '/users' })])));
    const reversed = dataOf(runDiff(snapshot([route(), route({ path: '/users' })]), snapshot([route()])));

    expect(entriesFor(reversed, 'breaking', 'GET /users')).toHaveLength(1);
    expect(reversed.summary.breaking).toBe(1);
    expect(data.summary.breaking).toBe(0);
  });

  it('classifies a narrowed parameter constraint as breaking', () => {
    const before = snapshot([
      route({ path: '/users/:id', params: [{ name: 'id', segmentIndex: 1 }] }),
    ]);
    const after = snapshot([
      route({
        path: '/users/:id',
        params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: '<int>' } }],
      }),
    ]);

    const data = dataOf(runDiff(before, after));
    expect(entriesFor(data, 'breaking', 'GET /users/:id')).toHaveLength(1);
  });

  it('classifies a public-to-authenticated policy change as breaking', () => {
    const before = snapshot([route({ authPolicy: 'public' })]);
    const after = snapshot([route({ authPolicy: 'authenticated' })]);

    const data = dataOf(runDiff(before, after));
    expect(entriesFor(data, 'breaking', 'GET /health')).toHaveLength(1);
  });

  it('classifies an added ENFORCES_AUTHN effect on a public route as breaking', () => {
    const before = snapshot([route({ authPolicy: 'public', effects: 0 })]);
    const after = snapshot([route({ authPolicy: 'public', effects: 2 })]);

    const data = dataOf(runDiff(before, after));
    expect(entriesFor(data, 'breaking', 'GET /health')).toHaveLength(1);
  });

  it('classifies an added ENFORCES_AUTHZ effect on a public route as breaking', () => {
    const before = snapshot([route({ authPolicy: 'public', effects: 0 })]);
    const after = snapshot([route({ authPolicy: 'public', effects: 4 })]);

    const data = dataOf(runDiff(before, after));
    expect(entriesFor(data, 'breaking', 'GET /health')).toHaveLength(1);
  });
});

describe('snapshot diff security weakening', () => {
  it.each([
    [2, 'ENFORCES_AUTHN'],
    [4, 'ENFORCES_AUTHZ'],
    [8, 'VALIDATES_INPUT'],
    [16, 'RATE_LIMITS'],
  ])('classifies a removed %s effect (%s) as security-weakened', (bit, name) => {
    const before = snapshot([route({ effects: bit })]);
    const after = snapshot([route({ effects: 0 })]);

    const data = dataOf(runDiff(before, after));
    const entries = entriesFor(data, 'security-weakened', 'GET /health');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.reason).toContain(name);
  });

  it.each([
    ['authorized', 'authenticated'],
    ['authenticated', 'public'],
    ['authenticated', 'webhook-hmac'],
    ['webhook-hmac', 'authenticated'],
    ['webhook-hmac', 'authorized'],
  ])('classifies %s -> %s policy change as security-weakened', (from, to) => {
    const data = dataOf(runDiff(snapshot([route({ authPolicy: from })]), snapshot([route({ authPolicy: to })])));
    expect(entriesFor(data, 'security-weakened', 'GET /health')).toHaveLength(1);
  });

  it('classifies a dropped authPolicy as security-weakened', () => {
    const data = dataOf(runDiff(snapshot([route({ authPolicy: 'authorized' })]), snapshot([route()])));
    expect(entriesFor(data, 'security-weakened', 'GET /health')).toHaveLength(1);
  });
});

describe('snapshot diff execution tier regressions', () => {
  it('classifies route-first-lean -> tier1-onion and names the newly added onion stage', () => {
    const before = snapshot([
      route({
        executionTier: 'route-first-lean',
        stages: [{ name: 'handler', kindName: 'HANDLER', kind: 5 }],
      }),
    ]);
    const after = snapshot([
      route({
        executionTier: 'tier1-onion',
        stages: [
          { name: 'handler', kindName: 'HANDLER', kind: 5 },
          { name: 'helmet', kindName: 'ONION', kind: 0 },
        ],
      }),
    ]);

    const data = dataOf(runDiff(before, after));
    const entries = entriesFor(data, 'perf-tier-regression', 'GET /health');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.reason).toContain('helmet');
    expect(entries[0]?.detail?.blockingStages).toEqual(['helmet']);
  });

  it.each([
    ['route-first-lean', 'tier1-direct'],
    ['tier1-direct', 'tier1-onion'],
  ])('classifies %s -> %s as a perf tier regression', (from, to) => {
    const data = dataOf(
      runDiff(snapshot([route({ executionTier: from })]), snapshot([route({ executionTier: to })])),
    );
    expect(entriesFor(data, 'perf-tier-regression', 'GET /health')).toHaveLength(1);
  });
});

describe('snapshot diff non-breaking changes', () => {
  it('classifies an added route as non-breaking', () => {
    const data = dataOf(runDiff(snapshot([route()]), snapshot([route(), route({ path: '/orders', method: 'POST' })])));
    expect(entriesFor(data, 'non-breaking', 'POST /orders')).toHaveLength(1);
    expect(data.summary.nonBreaking).toBe(1);
  });

  it('classifies an added HARDENS_HTTP effect as non-breaking', () => {
    const data = dataOf(runDiff(snapshot([route({ effects: 0 })]), snapshot([route({ effects: 32 })])));
    expect(entriesFor(data, 'non-breaking', 'GET /health')).toHaveLength(1);
  });

  it('classifies a metadata description change as non-breaking', () => {
    const data = dataOf(
      runDiff(
        snapshot([route({ metadata: { description: 'old' } })]),
        snapshot([route({ metadata: { description: 'new' } })]),
      ),
    );
    const entries = entriesFor(data, 'non-breaking', 'GET /health');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.reason).toContain('metadata');
  });
});

describe('snapshot diff route field and hash detection', () => {
  it('detects a routeSemanticHash-only change', () => {
    const data = dataOf(
      runDiff(
        snapshot([route({ routeSemanticHash: SHA_A })]),
        snapshot([route({ routeSemanticHash: SHA_B })]),
      ),
    );
    expect(data.changed).toBe(true);
    expect(data.routes.changed).toEqual([{ route: 'GET /health', changes: ['routeSemanticHash'] }]);
  });

  it('reports semanticHash and planHash changes in hashes', () => {
    const before = snapshot([route()], { hashes: splitHashes({ semanticHash: SHA_A, planHash: SHA_C }) });
    const after = snapshot([route()], { hashes: splitHashes({ semanticHash: SHA_B, planHash: SHA_F }) });

    const data = dataOf(runDiff(before, after));
    expect(data.hashes?.semanticChanged).toBe(true);
    expect(data.hashes?.planChanged).toBe(true);
    expect(data.hashes?.apiChanged).toBe(false);
  });
});

describe('snapshot diff identical snapshots', () => {
  it('reports no changes and no deltas for identical SHA-256 snapshots', () => {
    const dir = makeTempDir();
    const snap = snapshot([route({ effects: 2, authPolicy: 'authenticated' })]);
    const path = writeSnapshot(dir, 'same.json', snap);

    const data = dataOf(diffSnapshotFiles(path, path, dir));
    expect(data.changed).toBe(false);
    expect(data.deltas).toEqual([]);
    expect(data.summary).toEqual({
      breaking: 0,
      securityWeakened: 0,
      perfTierRegressions: 0,
      nonBreaking: 0,
    });
    expect(data.hashes?.hashAlgorithm).toBe('sha256');
    expect(data.hashes?.semanticChanged).toBe(false);
    expect(data.hashes?.planChanged).toBe(false);
  });

  it('classifies renamed and reordered parameters as removals and additions instead of index-matched constraint changes', () => {
    const before = snapshot([
      route({
        path: '/:user/:org',
        params: [
          { name: 'user', segmentIndex: 0, constraint: { type: 'uuid' } },
          { name: 'org', segmentIndex: 1, constraint: { type: 'int' } },
        ],
      }),
    ]);
    const after = snapshot([
      route({
        path: '/:user/:org',
        params: [
          { name: 'organization', segmentIndex: 0 },
          { name: 'userId', segmentIndex: 1 },
        ],
      }),
    ]);

    const data = dataOf(runDiff(before, after));
    const breaking = entriesFor(data, 'breaking', 'GET /:user/:org').map((e) => e.reason);
    const nonBreaking = entriesFor(data, 'non-breaking', 'GET /:user/:org');
    expect(nonBreaking).toEqual([]);
    expect(breaking).toContain('parameter "organization" was added');
    expect(breaking).toContain('parameter "userId" was added');
    expect(breaking).toContain('parameter "user" was removed');
    expect(breaking).toContain('parameter "org" was removed');
  });

  it('flags removed route-level securityCapabilities even when stages and routeSemanticHash are absent or unchanged', () => {
    const before = snapshot([
      route({ method: 'POST', path: '/transfer', securityCapabilities: ['csrf'] }),
    ]);
    const after = snapshot([
      route({ method: 'POST', path: '/transfer' }),
    ]);

    const data = dataOf(runDiff(before, after));
    expect(data.changed).toBe(true);
    expect(data.summary.securityWeakened).toBe(1);
    const weakened = entriesFor(data, 'security-weakened', 'POST /transfer');
    expect(weakened.some((e) => e.reason.includes('csrf'))).toBe(true);
  });
});
