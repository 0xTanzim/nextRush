import { describe, expect, it } from 'vitest';
import { drivers } from '../drivers';
import type { ConformanceDriver, RuntimeFidelity, Transport } from '../drivers/types';
import {
  SOCKET_UNSATISFIED_REASON,
  createScenarioLedger,
  proofLevelOf,
  type ScenarioRecord,
} from '../scenario';

function fakeDriver(transport: Transport, runtimeFidelity: RuntimeFidelity): ConformanceDriver {
  return {
    name: `fake-${transport}`,
    transport,
    runtimeFidelity,
    handlerTimeout504: true,
    teardownOnShutdown: true,
    honorsCloudflareIp: false,
    transportAbortFiresSignal: true,
    rawRequestTarget: false,
    dispatch: () => Promise.reject(new Error('the ledger never dispatches')),
    abortFiresSignal: () => Promise.resolve(false),
    timeoutResult: () => Promise.resolve(null),
    committedResponseOutlivesTimeout: () => Promise.reject(new Error('the ledger never dispatches')),
  };
}

function only(records: readonly ScenarioRecord[]): ScenarioRecord {
  const [record] = records;
  if (record === undefined) throw new Error('expected exactly one record');
  return record;
}

describe('scenario proof-level ledger', () => {
  it('1.4 refuses a socket-required scenario from an in-process driver, reporting the level it missed', () => {
    const registered: string[] = [];
    const ledger = createScenarioLedger((name) => {
      registered.push(name);
    });

    const accepted = ledger.register(
      fakeDriver('in-process', 'simulated'),
      '#25 real listener',
      { socketRequired: true },
      () => undefined
    );

    expect(accepted).toBe(false);
    expect(registered).toEqual([]);

    const record = only(ledger.records());
    expect(record.satisfied).toBe(false);
    expect(record.reason).toBe(SOCKET_UNSATISFIED_REASON);
    expect(record.reason).toContain('not satisfied at real-runtime level');
    expect(proofLevelOf(record)).toBe('not-satisfied');
  });

  it('1.4 registers the same scenario for a socket driver and reports real-runtime + socket', async () => {
    const registered: string[] = [];
    const callbacks: Array<() => void | Promise<void>> = [];
    const ledger = createScenarioLedger((name, fn) => {
      registered.push(name);
      callbacks.push(fn);
    });

    const accepted = ledger.register(
      fakeDriver('socket', 'real-runtime'),
      '#25 real listener',
      { socketRequired: true },
      () => undefined
    );

    expect(accepted).toBe(true);
    expect(registered).toEqual(['#25 real listener']);
    expect(proofLevelOf(only(ledger.records()))).toBe('not-satisfied');
    for (const run of callbacks) await run();
    expect(proofLevelOf(only(ledger.records()))).toBe('real-runtime+socket');
  });

  it('1.4 registers a scenario with no socket requirement for any driver, at that driver’s own level', async () => {
    const callbacks: Array<() => void | Promise<void>> = [];
    const ledger = createScenarioLedger((_name, fn) => {
      callbacks.push(fn);
    });

    expect(ledger.register(fakeDriver('in-process', 'simulated'), '#1', {}, () => undefined)).toBe(
      true
    );
    const secondDriver = fakeDriver('in-process', 'real-runtime');
    Object.defineProperty(secondDriver, 'name', { value: 'fake-in-process-real-runtime' });
    expect(ledger.register(secondDriver, '#1', {}, () => undefined)).toBe(true);

    expect(ledger.records().map(proofLevelOf)).toEqual(['not-satisfied', 'not-satisfied']);
    for (const run of callbacks) await run();
    expect(ledger.records().map(proofLevelOf)).toEqual(['simulated', 'real-runtime']);
  });

  it('rejects duplicate scenario titles for one driver', () => {
    const ledger = createScenarioLedger(() => undefined);
    const driver = fakeDriver('in-process', 'simulated');
    ledger.register(driver, '#25 real listener', {}, () => undefined);
    expect(() => ledger.register(driver, '#25 real listener', {}, () => undefined)).toThrow(
      'Duplicate conformance scenario for fake-in-process: #25 real listener'
    );
  });

  it('1.4 only the built-in socket driver can satisfy a socket-required scenario', async () => {
    const registered: string[] = [];
    const callbacks: Array<() => void | Promise<void>> = [];
    const ledger = createScenarioLedger((name, fn) => {
      registered.push(name);
      callbacks.push(fn);
    });

    for (const driver of drivers) {
      ledger.register(driver, '#25 real listener', { socketRequired: true }, () => undefined);
    }

    expect(registered).toEqual(['#25 real listener']);
    for (const run of callbacks) await run();
    expect(ledger.records().filter((r) => !r.satisfied).map((r) => r.driver)).toEqual([
      'bun',
      'deno',
      'edge',
      'serverless',
      'nextjs',
    ]);
  });

  it('1.5 declares transport and fidelity for every built-in driver', () => {
    const byName = new Map(drivers.map((d) => [d.name, d]));

    expect(byName.get('node')?.transport).toBe('socket');
    expect(byName.get('node')?.runtimeFidelity).toBe('real-runtime');

    for (const name of ['bun', 'deno', 'edge', 'serverless', 'nextjs']) {
      expect(byName.get(name)?.transport).toBe('in-process');
      expect(byName.get(name)?.runtimeFidelity).toBe('simulated');
    }
  });
});
