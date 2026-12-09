import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { diagnose } from '../../doctor/doctor.js';
import {
  DRIVER_REGISTRY,
  doctorDriverSpecs,
  driverCapabilities,
  driverIds,
  listDrivers,
  publishableDriverIds,
  registerDriver,
  selectDefaultDriverId,
  unregisterDriver,
} from '../../drivers/index.js';
import { resolveToolName } from '../../cli/run-options.js';
import { resolveRunInvocation } from '../../cli/run-plan.js';
import { derivePublishable } from '../../gates/publishable.js';
import { publishBlockers } from '../../gates/publish-mode.js';
import { loadModelFor } from '../../measure/load-model.js';
import { makePublishableConfig, multiFrameworkResults } from '../gates/publishable-fixtures.js';

const BUILT_IN = ['wrk', 'oha', 'k6', 'autocannon'];
const added = [];

function addDriver(driver, options) {
  registerDriver({ getVersion: () => 'fake 1', run: async () => ({ rps: 1 }), ...driver }, options);
  added.push(driver.id);
}

afterEach(() => {
  while (added.length > 0) unregisterDriver(added.pop());
});

test('the four built-in drivers are registered in a stable order', () => {
  assert.deepEqual(driverIds(), BUILT_IN);
});

test('every built-in driver states its capabilities and its doctor role explicitly', () => {
  for (const id of BUILT_IN) {
    const driver = DRIVER_REGISTRY[id];
    assert.equal(typeof driver.capabilities?.publishable, 'boolean', `${id}.capabilities.publishable`);
    assert.equal(typeof driver.capabilities?.openLoop, 'boolean', `${id}.capabilities.openLoop`);
    assert.ok(['required', 'optional', 'none'].includes(driver.doctor?.role), `${id}.doctor.role`);
  }
  assert.equal(driverCapabilities('autocannon').publishable, false);
  assert.equal(driverCapabilities('oha').openLoop, true);
  assert.equal(driverCapabilities('wrk').openLoop, false);
});

test('a driver without capabilities gets the safe defaults, so existing plug-ins keep working', () => {
  addDriver({ id: 'plain', isAvailable: () => true });
  assert.deepEqual({ ...driverCapabilities('plain') }, { publishable: true, openLoop: false, defaultRank: null });
  assert.equal(driverCapabilities('no-such-driver').publishable, true);
});

test('registerDriver rejects a duplicate id unless the caller opts into replacing it', () => {
  assert.throws(() => registerDriver({ id: 'wrk', run: async () => ({}) }), /"wrk" is already registered/);
  const original = DRIVER_REGISTRY.wrk;
  addDriver({ id: 'dup-a' });
  assert.throws(() => registerDriver({ id: 'dup-a', run: async () => ({}) }), /already registered/);
  registerDriver({ id: 'dup-a', run: async () => ({ rps: 2 }) }, { replace: true });
  assert.equal(DRIVER_REGISTRY.wrk, original);
});

test('registerDriver rejects a malformed descriptor with the field that is wrong', () => {
  assert.throws(() => registerDriver({}), /must provide \{ id, run \}/);
  assert.throws(() => registerDriver({ id: 'x' }), /"x" must provide/);
  assert.throws(
    () => registerDriver({ id: 'x', run: async () => ({}), capabilities: { publishabel: false } }),
    /unknown capability "publishabel"/
  );
  assert.throws(
    () => registerDriver({ id: 'x', run: async () => ({}), isAvailable: true }),
    /isAvailable must be a function/
  );
  assert.throws(
    () => registerDriver({ id: 'x', run: async () => ({}), doctor: { role: 'mandatory' } }),
    /doctor\.role must be one of/
  );
  assert.equal(Object.hasOwn(DRIVER_REGISTRY, 'x'), false);
});

test('--tool accepts a driver registered at runtime and names it in the error for an unknown one', () => {
  addDriver({ id: 'bombardier' });
  assert.equal(resolveToolName('bombardier', () => 'wrk'), 'bombardier');
  assert.throws(() => resolveToolName('curl', () => 'wrk'), (error) => {
    assert.equal(error.code, 'E_UNKNOWN_TOOL');
    assert.match(error.message, /bombardier/);
    return true;
  });
});

test('the default driver is the lowest-ranked one that is available', () => {
  assert.equal(selectDefaultDriverId(() => true), 'wrk');
  assert.equal(selectDefaultDriverId((id) => id !== 'wrk'), 'autocannon');
  addDriver({ id: 'preferred', capabilities: { defaultRank: 5 } });
  assert.equal(selectDefaultDriverId(() => true), 'preferred');
  assert.equal(selectDefaultDriverId((id) => id !== 'preferred'), 'wrk');
  assert.throws(() => selectDefaultDriverId(() => false), /No load driver is eligible/);
});

test('a plan picks its default driver through the registry and honours availability', () => {
  const plan = resolveRunInvocation({}, { driverAvailable: (id) => id === 'autocannon' });
  assert.equal(plan.toolName, 'autocannon');
});

test('--rate is accepted by any open-loop driver and refused, with the driver names, by the rest', () => {
  addDriver({ id: 'paced', capabilities: { openLoop: true } });
  assert.equal(resolveRunInvocation({ tool: 'paced', rate: '100' }).rate, 100);
  assert.throws(
    () => resolveRunInvocation({ tool: 'wrk', rate: '100' }),
    (error) => error.code === 'E_RATE_NEEDS_OHA' && /oha, paced/.test(error.message) && /--tool oha/.test(error.fix)
  );
  assert.deepEqual(loadModelFor('paced', 100), { kind: 'open-loop', offeredRate: 100, coordinatedOmissionCorrected: true });
  assert.equal(loadModelFor('paced', null).kind, 'closed-loop');
});

test('a driver that declares publishable:false blocks --publish and derivePublishable', () => {
  addDriver({ id: 'toy', capabilities: { publishable: false } });
  const blockers = publishBlockers({ toolName: 'toy', buildFreshness: { checked: true, staleCount: 0 }, environmentStart: { hostLoadAvg: 0.1 } });
  assert.equal(blockers[0].code, 'E_PUBLISH_TOOL');
  assert.match(blockers[0].message, /toy is a fallback load driver/);
  assert.match(blockers[0].fix, /Install wrk \(or pass --tool oha\|k6\)/);

  const outcome = derivePublishable(makePublishableConfig({ tool: 'toy' }), multiFrameworkResults());
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /toy is a fallback load generator/);
  assert.match(outcome.reason, /wrk, oha, k6/);
});

test('publishable drivers are listed best-ranked first', () => {
  assert.deepEqual(publishableDriverIds(), ['wrk', 'oha', 'k6']);
});

test('the doctor checks every driver that declares a doctor role, and only those', () => {
  assert.deepEqual(
    doctorDriverSpecs().map((spec) => `${spec.id}:${spec.role}`),
    ['wrk:required', 'oha:optional', 'k6:optional']
  );
  addDriver({ id: 'bombardier', binary: 'bombardier', doctor: { role: 'optional', purpose: 'extra generator' } });
  const probes = { installed: new Set(['wrk']), versions: { wrk: 'wrk 4' }, platform: 'linux', nodeVersion: 'v26', hostLoadAvg: 0.1, governors: [], turboDisabled: true, buildFreshness: { checked: true, staleCount: 0, packageCount: 1 }, pinning: { pinCores: '3,7', clientPinCores: '1,2', sharesPhysicalCore: false }, physicalCores: 4 };
  const report = diagnose(probes);
  const check = report.checks.find((c) => c.id === 'tool.bombardier');
  assert.equal(check.status, 'skip');
  assert.match(check.message, /optional: extra generator/);
  assert.equal(report.checks.some((c) => c.id === 'tool.autocannon'), false);
});

test('listDrivers exposes capabilities so an agent can choose a driver without reading source', () => {
  const oha = listDrivers().find((d) => d.id === 'oha');
  assert.deepEqual({ ...oha.capabilities }, { publishable: true, openLoop: true, defaultRank: null });
});
