import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp, type Application } from '@nextrush/core';
import { NextRushError } from '@nextrush/errors';
import { DOCTOR_PROVIDER, INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { DoctorCheck, Extension, ExtensionContext } from '@nextrush/types';
import {
  buildApplicationModel,
  computePlanHash,
  computeSemanticHash,
  doctor,
  inspect,
  sha256Hex,
  snapshot,
} from '../index';
import { tryCompileApplication } from '../model';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

type Provider = () => unknown;

interface ProviderHost {
  [DOCTOR_PROVIDER]?: Provider;
  [INSPECT_PROVIDER]?: Provider;
}

function newApp(): Application {
  return createApp({ env: 'development' });
}

function providerFailure(message: string): NextRushError {
  return new NextRushError(message, { code: 'TEST_PROVIDER_FAILURE' });
}

function fail(message: string): never {
  throw providerFailure(message);
}

function check(target: string, code = 'NR_TEST_EXTENSION'): DoctorCheck {
  return {
    id: `${code}:${target}`,
    code,
    severity: 'warning',
    target,
    message: `Problem on ${target}`,
    fix: `Repair ${target}`,
    retryable: false,
  };
}

function extension(
  name: string,
  providers: ProviderHost = {},
  setup: (ctx: ExtensionContext) => void = () => {},
): Extension & ProviderHost {
  return { name, setup, ...providers };
}

function exposeLedgerExtensions(app: Application, extensions: unknown): void {
  const readLedger = app[INSPECT_PROVIDER].bind(app);
  Object.defineProperty(app, INSPECT_PROVIDER, {
    configurable: true,
    value: () => ({ ...readLedger(), extensions }),
  });
}

function appWithLedger(extensions: readonly (Extension & ProviderHost)[]): Application {
  const app = newApp();
  for (const ext of extensions) app.extend(ext);
  exposeLedgerExtensions(app, extensions);
  return app;
}

async function appWithDecorations(decorations: Record<string, unknown>): Promise<Application> {
  const app = newApp();
  app.extend(
    extension('host', {}, (ctx) => {
      for (const [name, value] of Object.entries(decorations)) ctx.decorate(name, value);
    }),
  );
  exposeLedgerExtensions(app, undefined);
  await app.ready();
  return app;
}

function extensionChecks(app: Application): readonly DoctorCheck[] {
  return doctor(app).checks.filter(
    (c) => c.code === 'NR_TEST_EXTENSION' || c.code === 'NR_AX_PROVIDER_ERROR',
  );
}

function providerErrorTargets(app: Application): string[] {
  return doctor(app, { code: ['NR_AX_PROVIDER_ERROR'] }).checks.map((c) => c.target);
}

function expectedModel(app: Application, extensions: readonly string[], ready: boolean): string {
  const ir = tryCompileApplication(app)?.ir;
  if (ir === undefined) fail('expected the application to compile');
  const apiHash = sha256Hex('');
  const topologyHash = sha256Hex(
    extensions
      .map((e) => `ext:${e}`)
      .sort()
      .join('\n'),
  );
  const securityHash = sha256Hex('env:development');
  const semanticHash = computeSemanticHash(ir);
  return JSON.stringify({
    schema: 'nextrush.model.v1',
    environment: 'development',
    ready,
    hashes: {
      hashAlgorithm: 'sha256',
      semanticHash,
      planHash: computePlanHash(ir),
      apiHash,
      topologyHash,
      securityHash,
      modelHash: sha256Hex(`${apiHash}|${topologyHash}|${securityHash}|${semanticHash}`),
    },
    routes: [],
    mounts: [],
    middleware: [],
    extensions,
    checks: [],
    missingProviders: ['router'],
  });
}

describe('application model compatibility without extension providers', () => {
  it('keeps the pre-boot model and modelHash byte-identical when ledger extensions expose no providers', () => {
    const plain = extension('plain');
    const nonCallable = {
      name: 'odd',
      setup: () => {},
      [DOCTOR_PROVIDER]: 'nope',
      [INSPECT_PROVIDER]: 42,
    };
    const app = newApp();
    app.extend(plain);
    app.extend(nonCallable);
    exposeLedgerExtensions(app, undefined);
    const before = JSON.stringify(buildApplicationModel(app));

    exposeLedgerExtensions(app, [plain, nonCallable]);
    const model = buildApplicationModel(app);

    const expected = expectedModel(app, ['plain', 'odd'], false);
    expect(before).toBe(expected);
    expect(JSON.stringify(model)).toBe(expected);
    expect(Object.hasOwn(model, 'extensionSnapshots')).toBe(false);
  });

  it('keeps the booted model and modelHash byte-identical when decorations expose no providers', async () => {
    const bare = newApp();
    bare.extend(extension('host'));
    exposeLedgerExtensions(bare, undefined);
    await bare.ready();
    const baseline = buildApplicationModel(bare);

    const decorated = await appWithDecorations({
      client: { query: () => 1 },
      count: 3,
      nothing: null,
      callable: () => 1,
    });
    const model = buildApplicationModel(decorated);

    const expected = expectedModel(bare, ['host'], true);
    expect(JSON.stringify(baseline)).toBe(expected);
    expect(JSON.stringify(model)).toBe(expected);
    await bare.close();
    await decorated.close();
  });

  it('leaves every model hash unchanged when extensions contribute checks and snapshots', () => {
    const without = buildApplicationModel(appWithLedger([extension('jobs')]));
    const withProviders = buildApplicationModel(
      appWithLedger([
        extension('jobs', {
          [DOCTOR_PROVIDER]: () => [check('jobs/nightly')],
          [INSPECT_PROVIDER]: () => ({ jobs: ['nightly'] }),
        }),
      ]),
    );
    expect(withProviders.extensionSnapshots).toEqual({ jobs: { jobs: ['nightly'] } });
    expect(withProviders.hashes).toEqual(without.hashes);
  });
});

describe('extension doctor provider collection', () => {
  it('surfaces checks from ledger extensions before boot without running setup', () => {
    let booted = false;
    const app = appWithLedger([
      extension('jobs', { [DOCTOR_PROVIDER]: () => [check('jobs/nightly')] }, () => {
        booted = true;
      }),
      extension('mail', { [DOCTOR_PROVIDER]: () => ({ checks: [check('mail/smtp')] }) }),
    ]);

    expect(extensionChecks(app)).toEqual([check('jobs/nightly'), check('mail/smtp')]);
    expect(doctor(app).status).toBe('degraded');
    expect(booted).toBe(false);
  });

  it('surfaces checks from decorated objects after boot', async () => {
    const app = await appWithDecorations({
      jobs: { [DOCTOR_PROVIDER]: () => [check('jobs/nightly')] },
    });
    expect(extensionChecks(app)).toEqual([check('jobs/nightly')]);
    await app.close();
  });

  it('queries an object once when it is reachable from the ledger and several decorations', async () => {
    let doctorCalls = 0;
    let inspectCalls = 0;
    const shared = extension(
      'jobs',
      {
        [DOCTOR_PROVIDER]: () => [check(`jobs/call-${String(++doctorCalls)}`)],
        [INSPECT_PROVIDER]: () => ({ calls: ++inspectCalls }),
      },
      (ctx) => {
        ctx.decorate('scheduler', shared);
        ctx.decorate('alias', shared);
      },
    );
    const app = appWithLedger([shared]);
    exposeLedgerExtensions(app, [shared, shared]);
    await app.ready();

    const model = buildApplicationModel(app);
    expect(doctorCalls).toBe(1);
    expect(inspectCalls).toBe(1);
    expect(model.checks).toEqual([check('jobs/call-1')]);
    expect(model.extensionSnapshots).toEqual({ jobs: { calls: 1 } });
    expect(extensionChecks(app)).toEqual([check('jobs/call-1')]);
    await app.close();
  });

  it('does not re-query the app, router, mounted routers, or container exposed as decorations', async () => {
    const router = createCompilableTestRouter();
    const child = createCompilableTestRouter();
    let containerCalls = 0;
    const container = {
      [DOCTOR_PROVIDER]: () => [check(`container/${String(++containerCalls)}`)],
      [INSPECT_PROVIDER]: () => ({ data: { providers: [] } }),
    };
    const app = createApp({ env: 'development', router, container: container as never });
    app.route('/child', child);
    app.extend(
      extension('host', {}, (ctx) => {
        ctx.decorate('self', app);
        ctx.decorate('rootRouter', router);
        ctx.decorate('childRouter', child);
        ctx.decorate('di', container);
      }),
    );
    await app.ready();

    const model = buildApplicationModel(app);
    expect(containerCalls).toBe(1);
    expect(Object.hasOwn(model, 'extensionSnapshots')).toBe(false);
    await app.close();
  });

  it('reports a throwing extension doctor provider and keeps collecting from the others', () => {
    const app = appWithLedger([
      extension('broken', { [DOCTOR_PROVIDER]: () => fail('doctor exploded') }),
      extension('healthy', { [DOCTOR_PROVIDER]: () => [check('healthy/ok')] }),
    ]);
    const [failure, healthy] = extensionChecks(app);
    expect(failure).toMatchObject({
      code: 'NR_AX_PROVIDER_ERROR',
      severity: 'warning',
      target: 'extension:broken',
    });
    expect(failure?.message).toContain('doctor exploded');
    expect(healthy).toEqual(check('healthy/ok'));
  });
});

describe('extension inspect provider snapshots', () => {
  it('collects snapshots from ledger extensions and decorated objects with sorted keys', async () => {
    const jobs = extension(
      'jobs',
      { [INSPECT_PROVIDER]: () => ({ zone: 'UTC', jobs: [{ name: 'nightly', every: 1000 }] }) },
      (ctx) => {
        ctx.decorate('cache', { [INSPECT_PROVIDER]: () => ({ size: 2, backend: 'memory' }) });
      },
    );
    const app = appWithLedger([jobs]);
    expect(JSON.stringify(buildApplicationModel(app).extensionSnapshots)).toBe(
      '{"jobs":{"jobs":[{"every":1000,"name":"nightly"}],"zone":"UTC"}}',
    );

    await app.ready();
    const expected =
      '{"cache":{"backend":"memory","size":2},"jobs":{"jobs":[{"every":1000,"name":"nightly"}],"zone":"UTC"}}';
    expect(JSON.stringify(buildApplicationModel(app).extensionSnapshots)).toBe(expected);
    expect(JSON.stringify((await snapshot(app)).model.extensionSnapshots)).toBe(expected);
    await app.close();
  });

  it('calls providers with their host as receiver and detaches the snapshot from live state', () => {
    class LiveExtension {
      readonly name = 'live';
      readonly state = { items: ['a'] };
      setup(): void {}
      [INSPECT_PROVIDER](): unknown {
        return this.state;
      }
      [DOCTOR_PROVIDER](): DoctorCheck[] {
        return [check(this.name)];
      }
    }
    const live = new LiveExtension();
    const model = buildApplicationModel(appWithLedger([live]));
    live.state.items.push('b');
    expect(model.extensionSnapshots).toEqual({ live: { items: ['a'] } });
    expect(model.checks).toEqual([check('live')]);
  });

  it('serializes snapshots with standard JSON semantics', () => {
    const app = appWithLedger([
      extension('codec', {
        [INSPECT_PROVIDER]: () => ({
          at: new Date(0),
          dropped: undefined,
          list: [undefined, null, true],
        }),
      }),
      extension('scalar', { [INSPECT_PROVIDER]: () => null }),
    ]);
    expect(buildApplicationModel(app).extensionSnapshots).toEqual({
      codec: { at: '1970-01-01T00:00:00.000Z', list: [null, null, true] },
      scalar: null,
    });
  });

  it('produces identical snapshot bytes regardless of discovery and key order', async () => {
    const entry = fc.record({
      name: fc.stringMatching(/^[a-z]{1,8}$/),
      payload: fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), fc.jsonValue({ maxDepth: 2 })),
    });
    const reverseKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reverseKeys);
      if (value === null || typeof value !== 'object') return value;
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([k, v]) => [k, reverseKeys(v)]),
      );
    };
    const build = (entries: readonly { name: string; payload: unknown }[]) =>
      buildApplicationModel(
        appWithLedger(entries.map((e) => extension(e.name, { [INSPECT_PROVIDER]: () => e.payload }))),
      ).extensionSnapshots;

    await fc.assert(
      fc.property(
        fc.uniqueArray(entry, { selector: (e) => e.name, minLength: 1, maxLength: 5 }),
        (entries) => {
          const forward = build(entries);
          const backward = build(
            entries.toReversed().map((e) => ({ name: e.name, payload: reverseKeys(e.payload) })),
          );
          expect(JSON.stringify(backward)).toBe(JSON.stringify(forward));
          expect(forward).toEqual(
            JSON.parse(JSON.stringify(Object.fromEntries(entries.map((e) => [e.name, e.payload])))),
          );
        },
      ),
      { seed: 20261231, numRuns: 40 },
    );
  });

  it('keeps distinct snapshots when names collide or are missing', async () => {
    const first = extension('dup', { [INSPECT_PROVIDER]: () => 1 }, (ctx) => {
      ctx.decorate('dup', { [INSPECT_PROVIDER]: () => 3 });
    });
    const app = appWithLedger([first]);
    exposeLedgerExtensions(app, [
      first,
      { name: 'dup', [INSPECT_PROVIDER]: () => 2 },
      { [INSPECT_PROVIDER]: () => 4 },
      { name: '', [INSPECT_PROVIDER]: () => 5 },
    ]);
    await app.ready();
    expect(buildApplicationModel(app).extensionSnapshots).toEqual({
      dup: 1,
      'dup#2': 2,
      'dup#3': 3,
      'extension-2': 4,
      'extension-3': 5,
    });
    await app.close();
  });

  it('stores prototype-like names as own data properties', () => {
    const payload: unknown = JSON.parse('{"__proto__":{"polluted":true}}');
    const app = appWithLedger([extension('__proto__', { [INSPECT_PROVIDER]: () => payload })]);
    const snapshots = buildApplicationModel(app).extensionSnapshots;
    expect(Object.getPrototypeOf(snapshots)).toBe(Object.prototype);
    expect(Object.hasOwn(snapshots ?? {}, '__proto__')).toBe(true);
    expect(JSON.stringify(snapshots)).toBe('{"__proto__":{"__proto__":{"polluted":true}}}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('ignores a non-array ledger and non-object entries', () => {
    const app = newApp();
    exposeLedgerExtensions(app, { jobs: { [INSPECT_PROVIDER]: () => 1 } });
    expect(Object.hasOwn(buildApplicationModel(app), 'extensionSnapshots')).toBe(false);

    exposeLedgerExtensions(app, [null, 'jobs', 7, { name: 'jobs', [INSPECT_PROVIDER]: () => 1 }]);
    expect(buildApplicationModel(app).extensionSnapshots).toEqual({ jobs: 1 });
  });
});

describe('extension provider failure isolation', () => {
  it('isolates a throwing inspect provider while inspect and doctor keep working', async () => {
    const app = await appWithDecorations({
      broken: { [INSPECT_PROVIDER]: () => fail('inspect exploded') },
      healthy: { [INSPECT_PROVIDER]: () => ({ ok: true }) },
    });

    expect(buildApplicationModel(app).extensionSnapshots).toEqual({ healthy: { ok: true } });
    const [failure] = inspect(app).checks ?? [];
    expect(failure).toMatchObject({
      id: 'ax-provider-error-extension:broken.inspect',
      code: 'NR_AX_PROVIDER_ERROR',
      severity: 'warning',
      target: 'extension:broken.inspect',
      retryable: false,
      state: 'observed',
    });
    expect(failure?.message).toContain('inspect exploded');
    expect(failure?.fix).toContain('[INSPECT_PROVIDER]()');
    expect(doctor(app).status).toBe('degraded');
    expect(providerErrorTargets(app)).toEqual(['extension:broken.inspect']);
    await app.close();
  });

  it('reports both failures and omits the snapshot field when no snapshot was collected', () => {
    const app = appWithLedger([
      extension('broken', {
        [DOCTOR_PROVIDER]: () => fail('doctor exploded'),
        [INSPECT_PROVIDER]: () => fail('inspect exploded'),
      }),
    ]);
    const model = buildApplicationModel(app);
    expect(Object.hasOwn(model, 'extensionSnapshots')).toBe(false);
    expect(providerErrorTargets(app)).toEqual(['extension:broken', 'extension:broken.inspect']);
  });

  it.each<[string, Provider]>([
    [
      'a circular structure',
      () => {
        const loop: Record<string, unknown> = {};
        loop.self = loop;
        return loop;
      },
    ],
    ['a bigint', () => ({ id: 1n })],
    ['undefined', () => undefined],
    ['a function', () => () => 1],
    ['a rejected promise', () => Promise.reject(providerFailure('late failure'))],
  ])('isolates a snapshot that is %s', (_label, provider) => {
    const app = appWithLedger([extension('bad', { [INSPECT_PROVIDER]: provider })]);
    expect(Object.hasOwn(buildApplicationModel(app), 'extensionSnapshots')).toBe(false);
    expect(providerErrorTargets(app)).toEqual(['extension:bad.inspect']);
  });

  it('isolates hostile property access on decorated objects', async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const hostileGetters = {
      get [DOCTOR_PROVIDER](): Provider {
        return fail('doctor getter');
      },
      get [INSPECT_PROVIDER](): Provider {
        return fail('inspect getter');
      },
    };
    const app = await appWithDecorations({
      hostile: hostileGetters,
      revoked: proxy,
      healthy: { [INSPECT_PROVIDER]: () => 'ok' },
    });
    expect(buildApplicationModel(app).extensionSnapshots).toEqual({ healthy: 'ok' });
    expect(providerErrorTargets(app)).toEqual([
      'extension:hostile',
      'extension:hostile.inspect',
      'extension:revoked',
      'extension:revoked.inspect',
    ]);
    await app.close();
  });

  it('falls back to a positional key when a ledger entry name getter throws', () => {
    const app = newApp();
    exposeLedgerExtensions(app, [
      {
        get name(): string {
          return fail('name getter');
        },
        [INSPECT_PROVIDER]: () => 'ok',
      },
    ]);
    expect(buildApplicationModel(app).extensionSnapshots).toEqual({ 'extension-0': 'ok' });
  });

  it('includes extensionSnapshots in inspect() when extensions section is selected and omits when excluded', () => {
    const app = appWithLedger([extension('schedule', { [INSPECT_PROVIDER]: () => ({ jobs: [] }) })]);
    const included = inspect(app, { include: ['extensions'] });
    expect(included.extensionSnapshots).toEqual({ schedule: { jobs: [] } });
    const excluded = inspect(app, { include: ['routes'] });
    expect(Object.hasOwn(excluded, 'extensionSnapshots')).toBe(false);
  });
});
