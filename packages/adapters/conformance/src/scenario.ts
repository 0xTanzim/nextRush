import type { ConformanceDriver, RuntimeFidelity, Transport } from './drivers/types';
import { it } from '@nextrush/adapter-conformance/test-primitives';

export interface ScenarioOptions {
  readonly socketRequired?: boolean;
}

export interface ScenarioRecord {
  readonly driver: string;
  readonly scenario: string;
  readonly transport: Transport;
  readonly runtimeFidelity: RuntimeFidelity;
  readonly socketRequired: boolean;
  readonly satisfied: boolean;
  readonly reason?: string;
}

export const SOCKET_UNSATISFIED_REASON =
  'not satisfied at real-runtime level: the scenario requires a real HTTP listener ' +
  'and this driver invokes the handler in-process';

export type ScenarioRegistrar = (name: string, fn: () => void | Promise<void>) => void;

export interface ScenarioLedger {
  register(
    driver: ConformanceDriver,
    name: string,
    options: ScenarioOptions,
    fn: () => void | Promise<void>
  ): boolean;

  records(): readonly ScenarioRecord[];
  report(): string;
}

export function proofLevelOf(record: ScenarioRecord): string {
  if (!record.satisfied) return 'not-satisfied';
  return record.transport === 'socket'
    ? `${record.runtimeFidelity}+socket`
    : record.runtimeFidelity;
}

function renderReport(records: readonly ScenarioRecord[]): string {
  const lines = ['scenario proof levels (driver / level / scenario)'];
  for (const record of records) {
    const suffix = record.reason === undefined ? '' : ` — ${record.reason}`;
    lines.push(
      `  ${record.driver.padEnd(12)} ${proofLevelOf(record).padEnd(22)} ${record.scenario}${suffix}`
    );
  }
  const satisfied = records.filter((r) => r.satisfied);
  const socket = satisfied.filter((r) => r.transport === 'socket').length;
  const onRealRuntime = satisfied.filter((r) => r.runtimeFidelity === 'real-runtime').length;
  const refused = records.length - satisfied.length;
  lines.push(
    `  ${String(records.length)} recorded — ${String(satisfied.length)} satisfied ` +
      `(${String(socket)} over a real socket, ${String(onRealRuntime)} on the real runtime), ` +
      `${String(refused)} not satisfied`
  );
  return lines.join('\n');
}

// Inject registrar so runners wire their own `it` and tests need no framework.
export function createScenarioLedger(test: ScenarioRegistrar): ScenarioLedger {
  const entries: ScenarioRecord[] = [];
  const registeredKeys = new Set<string>();

  return {
    register(driver, name, options, fn) {
      const key = `${driver.name}\0${name}`;
      if (registeredKeys.has(key)) {
        throw new Error(`Duplicate conformance scenario for ${driver.name}: ${name}`);
      }
      registeredKeys.add(key);
      const socketRequired = options.socketRequired === true;
      const base = {
        driver: driver.name,
        scenario: name,
        transport: driver.transport,
        runtimeFidelity: driver.runtimeFidelity,
        socketRequired,
      } as const;

      if (socketRequired && driver.transport !== 'socket') {
        entries.push({ ...base, satisfied: false, reason: SOCKET_UNSATISFIED_REASON });
        return false;
      }

      entries.push({ ...base, satisfied: true });
      test(name, fn);
      return true;
    },
    records: () => entries,
    report: () => renderReport(entries),
  };
}

const defaultLedger = createScenarioLedger(it);

export function registerScenario(
  driver: ConformanceDriver,
  name: string,
  options: ScenarioOptions,
  fn: () => void | Promise<void>
): boolean {
  return defaultLedger.register(driver, name, options, fn);
}

export function scenarioRecords(): readonly ScenarioRecord[] {
  return defaultLedger.records();
}

export function scenarioReport(): string {
  return defaultLedger.report();
}
