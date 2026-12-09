import { autocannonDriver } from './autocannon-worker.js';
import { capabilitiesOf, doctorSpecOf, validateDriver } from './contract.js';
import { k6Driver } from './k6.js';
import { ohaDriver } from './oha.js';
import { wrkDriver } from './wrk.js';

export const DRIVER_REGISTRY = {};

export function registerDriver(driver, { replace = false } = {}) {
  validateDriver(driver);
  if (Object.hasOwn(DRIVER_REGISTRY, driver.id) && !replace) {
    throw new Error(`Driver "${driver.id}" is already registered; pass { replace: true } to override it`);
  }
  DRIVER_REGISTRY[driver.id] = {
    isAvailable: () => true,
    getVersion: () => driver.id,
    ...driver,
  };
}

export function unregisterDriver(id) {
  delete DRIVER_REGISTRY[id];
}

for (const driver of [wrkDriver, ohaDriver, k6Driver, autocannonDriver]) {
  registerDriver(driver);
}

export function getDriver(id) {
  const driver = DRIVER_REGISTRY[id];
  if (!driver) {
    throw new Error(`Unknown driver "${id}". Available: ${driverIds().join(', ')}`);
  }
  return driver;
}

export function driverIds() {
  return Object.keys(DRIVER_REGISTRY);
}

export function driverCapabilities(id) {
  return capabilitiesOf(DRIVER_REGISTRY[id]);
}

export function publishableDriverIds() {
  const rankOf = (id) => capabilitiesOf(DRIVER_REGISTRY[id]).defaultRank ?? Number.POSITIVE_INFINITY;
  return driverIds()
    .filter((id) => capabilitiesOf(DRIVER_REGISTRY[id]).publishable)
    .sort((a, b) => rankOf(a) - rankOf(b));
}

export function selectDefaultDriverId(isAvailable = (id) => DRIVER_REGISTRY[id].isAvailable()) {
  const ranked = Object.values(DRIVER_REGISTRY)
    .map((driver) => ({ id: driver.id, rank: capabilitiesOf(driver).defaultRank }))
    .filter((entry) => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank);
  const chosen = ranked.find((entry) => isAvailable(entry.id));
  if (!chosen) {
    throw new Error('No load driver is eligible to be the default: register one with capabilities.defaultRank');
  }
  return chosen.id;
}

export function doctorDriverSpecs() {
  return Object.values(DRIVER_REGISTRY)
    .map((driver) => ({ id: driver.id, ...doctorSpecOf(driver) }))
    .filter((spec) => spec.role === 'required' || spec.role === 'optional');
}

export function listDrivers() {
  return Object.values(DRIVER_REGISTRY).map((d) => ({
    id: d.id,
    available: d.isAvailable(),
    version: d.getVersion(),
    capabilities: capabilitiesOf(d),
  }));
}
