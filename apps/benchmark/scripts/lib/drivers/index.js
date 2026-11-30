/**
 * Pluggable Load-Driver Registry — uniform out-of-process interface across
 * `wrk`, `oha`, `k6`, worker-isolated `autocannon`, and extensible native drivers.
 */

import { execSync } from 'node:child_process';

import { readWrkVersion, runWrk, writeGeneratedScript } from '../tools/wrk.js';
import { readAutocannonVersion, runAutocannonIsolated } from './autocannon-worker.js';
import { hasK6, readK6Version, runK6 } from './k6.js';
import { hasOha, readOhaVersion, runOha } from './oha.js';

function hasWrk() {
  try {
    execSync('command -v wrk', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export const DRIVER_REGISTRY = {
  wrk: {
    id: 'wrk',
    binary: 'wrk',
    isAvailable: hasWrk,
    getVersion: readWrkVersion,
    async run(opts) {
      const wrkOpts = {
        url: opts.url,
        connections: opts.connections,
        threads: opts.threads,
        duration: opts.duration,
        latency: true,
        pinCores: opts.pinCores ?? null,
      };
      if (opts.scenario?.method === 'POST' && opts.runId) {
        wrkOpts.scriptPath = writeGeneratedScript(opts.scenario, opts.runId);
      }
      const res = await runWrk(wrkOpts);
      return { driver: 'wrk', ...res };
    },
  },
  oha: {
    id: 'oha',
    binary: 'oha',
    isAvailable: hasOha,
    getVersion: readOhaVersion,
    async run(opts) {
      return runOha({
        url: opts.url,
        method: opts.scenario?.method ?? opts.method ?? 'GET',
        headers: opts.scenario?.headers ?? opts.headers,
        body: opts.scenario?.body ?? opts.body,
        connections: opts.connections,
        threads: opts.threads,
        duration: opts.duration,
        pinCores: opts.pinCores ?? null,
        latencyCorrection: opts.latencyCorrection ?? false,
      });
    },
  },
  k6: {
    id: 'k6',
    binary: 'k6',
    isAvailable: hasK6,
    getVersion: readK6Version,
    async run(opts) {
      return runK6({
        url: opts.url,
        method: opts.scenario?.method ?? opts.method ?? 'GET',
        headers: opts.scenario?.headers ?? opts.headers,
        body: opts.scenario?.body ?? opts.body,
        connections: opts.connections,
        threads: opts.threads,
        duration: opts.duration,
        pinCores: opts.pinCores ?? null,
        runId: opts.runId ?? 'adhoc',
        scenarioId: opts.scenario?.id ?? 'default',
      });
    },
  },
  autocannon: {
    id: 'autocannon',
    binary: 'autocannon',
    isAvailable: () => true,
    getVersion: readAutocannonVersion,
    async run(opts) {
      return runAutocannonIsolated({
        url: opts.url,
        connections: opts.connections,
        threads: opts.threads,
        duration: opts.duration,
        pipelining: 1,
        method: opts.scenario?.method ?? opts.method ?? 'GET',
        body: opts.scenario?.body ?? opts.body,
        headers: opts.scenario?.headers ?? opts.headers,
        pinCores: opts.pinCores ?? null,
      });
    },
  },
};

export function registerDriver(driver) {
  if (!driver?.id || typeof driver.run !== 'function') {
    throw new Error('Driver must provide { id, run }');
  }
  DRIVER_REGISTRY[driver.id] = driver;
}

export function getDriver(id) {
  const driver = DRIVER_REGISTRY[id];
  if (!driver) {
    throw new Error(`Unknown driver "${id}". Available: ${Object.keys(DRIVER_REGISTRY).join(', ')}`);
  }
  return driver;
}

export function listDrivers() {
  return Object.values(DRIVER_REGISTRY).map((d) => ({
    id: d.id,
    available: d.isAvailable(),
    version: d.getVersion(),
  }));
}
