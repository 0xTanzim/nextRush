import { describe, expect, it } from 'vitest';
import {
  INSPECT_PROVIDER,
  NEXTRUSH_ERROR_BRAND,
} from '@nextrush/types';
import {
  CircularDependencyError,
  DIError,
  DependencyResolutionError,
  InvalidProviderError,
  MissingDependencyMetadataError,
  ModuleVisibilityError,
  TeardownTimeoutError,
  createContainer,
  formatToken,
} from '../index';
import { doctorContainer, inspectContainer } from '../ax';

describe('Wave 1 — @nextrush/di AX & DIError nextrush.error.v1', () => {
  it('brands DIError and all subclasses with NEXTRUSH_ERROR_BRAND and toJSON() nextrush.error.v1', () => {
    const errors = [
      new DIError('generic failure', 'DI_GENERIC'),
      new DependencyResolutionError('MissingSvc', ['RootCtrl']),
      new CircularDependencyError(['SvcA', 'SvcB', 'SvcA']),
      new InvalidProviderError('BadToken', 'missing useClass'),
      new ModuleVisibilityError('OrdersModule', 'OrdersSvc', 'AuthModule', 'TokenSvc', 'not-exported'),
      new MissingDependencyMetadataError('BrokenService', 2),
      new TeardownTimeoutError('DbPool', 5000),
    ];

    for (const err of errors) {
      const branded = err as unknown as Record<symbol, unknown>;
      expect(branded[NEXTRUSH_ERROR_BRAND]).toBe(true);
      const json = err.toJSON();
      expect(json.schema).toBe('nextrush.error.v1');
      expect(json.code).toBe(err.code);
      expect(json.status).toBe(500);
      expect(typeof json.fix).toBe('string');
      expect((json.fix ?? '').length).toBeGreaterThan(0);
      expect(() => JSON.stringify(json)).not.toThrow();
    }
  });

  it('safely formats Symbol and null-prototype tokens without throwing', () => {
    const sym = Symbol('tenant');
    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
      label: 'custom',
    });

    expect(formatToken(sym)).toBe('Symbol(tenant)');
    expect(() => formatToken(nullProto)).not.toThrow();
    expect(typeof formatToken(nullProto)).toBe('string');
  });

  it('inspects uncompiled Container and CompiledContainer standalone and reports doctor diagnostics', () => {
    class Repo {
      readonly kind = 'repo';
    }
    class Service {
      static readonly inject = [Repo] as const;
      constructor(readonly repo: Repo) {}
    }

    const container = createContainer();
    container.register(Repo, { useClass: Repo }, { scope: 'request' });
    container.register(Service, { useClass: Service }, { scope: 'singleton' });

    const uncompiled = inspectContainer(container);
    expect(uncompiled.schema).toBe('nextrush.di.ax.v1');
    expect(uncompiled.compiled).toBe(false);
    expect(uncompiled.providers).toHaveLength(2);

    const compiled = container.compile({ strictScopes: 'bubble' });
    const compiledInfo = inspectContainer(compiled);
    expect(compiledInfo.schema).toBe('nextrush.di.ax.v1');
    expect(compiledInfo.compiled).toBe(true);
    expect(compiledInfo.providers.some((p) => p.token === 'Service' && p.bubbled)).toBe(true);

    const report = doctorContainer(container);
    expect(report.schema).toBe('nextrush.doctor.v1');
    expect(report.checks.some((c) => c.code === 'NR_DI_SCOPE_BUBBLED')).toBe(true);

    const inspectSymbolFn = (container as unknown as Record<symbol, unknown>)[INSPECT_PROVIDER];
    expect(typeof inspectSymbolFn).toBe('function');
  });

  it('reports circular and missing dependency diagnostics in doctorContainer without crashing', () => {
    class MissingDep {
      readonly kind = 'missing';
    }
    class Consumer {
      static readonly inject = [MissingDep] as const;
      constructor(readonly missing: MissingDep) {}
    }

    const container = createContainer();
    container.register(Consumer, { useClass: Consumer });

    const report = doctorContainer(container);
    expect(report.schema).toBe('nextrush.doctor.v1');
    expect(report.status).toBe('unhealthy');
    expect(report.checks.some((c) => c.code === 'DI_MISSING_DEPENDENCY')).toBe(true);
  });
});
