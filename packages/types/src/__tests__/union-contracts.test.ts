import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  Container,
  Provider,
  ProxyTrust,
  Runtime,
  Scope,
  SecurityAuditVerdict,
  StandardSchemaProps,
  StandardSchemaResult,
} from '../index';

describe('union contracts', () => {
  it('ProxyTrust rejects true, and Provider accepts its three shapes but not an empty object', () => {
    expectTypeOf<ProxyTrust>().toEqualTypeOf<false | number | string[]>();
    const untrusted: ProxyTrust = false;
    const hops: ProxyTrust = 2;
    const peers: ProxyTrust = ['10.0.0.0/8'];
    expect(untrusted).toBe(false);
    expect(hops).toBe(2);
    expect(peers).toEqual(['10.0.0.0/8']);
    // @ts-expect-error true would trust every hop unconditionally
    const badTrust: ProxyTrust = true;
    expect(badTrust).toBe(true);
    // @ts-expect-error deno2 is not a Runtime
    const badRuntime: Runtime = 'deno2';
    expect(badRuntime).toBe('deno2');
    expectTypeOf<Scope>().toEqualTypeOf<'singleton' | 'transient' | 'request'>();
    class Service {}
    const classProvider: Provider<Service> = { useClass: Service };
    const factoryProvider: Provider<Service> = { useFactory: () => new Service(), inject: ['dep'] };
    const valueProvider: Provider<Service> = { useValue: new Service() };
    expect(typeof classProvider.useClass).toBe('function');
    expect(typeof factoryProvider.useFactory).toBe('function');
    expect(valueProvider.useValue).toBeInstanceOf(Service);
    expectTypeOf<Container['resolve']>().toBeFunction();
    // @ts-expect-error an empty object is none of the three Provider shapes
    const bad: Provider<Service> = {};
    expect(bad).toEqual({});
  });

  it('SecurityAuditVerdict discriminates ok (no message) from warn/throw (message required)', () => {
    const ok: SecurityAuditVerdict = { level: 'ok' };
    const warn: SecurityAuditVerdict = { level: 'warn', message: 'dev only' };
    const failure: SecurityAuditVerdict = { level: 'throw', message: 'no module' };
    expect(ok.level).toBe('ok');
    expect(warn.level).toBe('warn');
    expect(failure.level).toBe('throw');
    // @ts-expect-error the ok branch has no message field
    const badOk: SecurityAuditVerdict = { level: 'ok', message: 'extra' };
    expect(badOk.level).toBe('ok');
    // @ts-expect-error the warn branch requires message
    const badWarn: SecurityAuditVerdict = { level: 'warn' };
    expect(badWarn.level).toBe('warn');
  });

  it('StandardSchema version is literal 1 and the result union discriminates success from issues', () => {
    expectTypeOf<StandardSchemaProps['version']>().toEqualTypeOf<1>();
    // @ts-expect-error version 2 does not exist in StandardSchemaV1
    const badVersion: StandardSchemaProps['version'] = 2;
    expect(badVersion).toBe(2);
    const ok: StandardSchemaResult<number> = { value: 42 };
    const failed: StandardSchemaResult<number> = { issues: [{ message: 'bad' }] };
    expect(ok.value).toBe(42);
    expect(failed.issues).toHaveLength(1);
    // @ts-expect-error success branch cannot also carry issues
    const badOk: StandardSchemaResult<number> = { value: 42, issues: [{ message: 'bad' }] };
    expect(Object.keys(badOk).sort()).toEqual(['issues', 'value']);
    // @ts-expect-error failure branch requires issues
    const badFailed: StandardSchemaResult<number> = {};
    expect(badFailed.issues).toBeUndefined();
  });
});
