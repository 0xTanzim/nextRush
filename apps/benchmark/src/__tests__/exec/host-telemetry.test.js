import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  computeEffectiveGhz,
  computeIrqDelta,
  computePsiDelta,
  evaluateThermalFreqStatus,
  parseInterruptsText,
  parsePsiText,
  parseSoftirqsText,
  readCpuFreqMhz,
  readPackageTempC,
} from '../../exec/host-telemetry.js';

test('computeEffectiveGhz enforces matching counter scopes and rejects mismatch as invalid', () => {
  const mismatch = computeEffectiveGhz(3_800_000_000, 1000, 'user', 'all');
  assert.equal(mismatch.status, 'invalid');
  assert.equal(mismatch.value, null);
  assert.equal(mismatch.error, 'counter_scope_mismatch');

  const ok = computeEffectiveGhz(3_850_000_000, 1000, 'user', 'user');
  assert.equal(ok.status, 'measured');
  assert.equal(ok.value, 3.85);
  assert.equal(ok.unit, 'GHz');

  const missing = computeEffectiveGhz(null, 1000, 'user', 'user');
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.value, null);
});

test('readPackageTempC reads x86_pkg_temp and degrades cleanly when absent', () => {
  const ok = readPackageTempC({
    readdir: () => ['thermal_zone0', 'thermal_zone1'],
    readFile: (path) => {
      if (path.endsWith('thermal_zone0/type')) return 'acpitz\n';
      if (path.endsWith('thermal_zone1/type')) return 'x86_pkg_temp\n';
      if (path.endsWith('thermal_zone1/temp')) return '74500\n';
      throw new Error('ENOENT');
    },
  });
  assert.equal(ok.status, 'measured');
  assert.equal(ok.value, 74.5);
  assert.equal(ok.unit, 'celsius');

  const missing = readPackageTempC({ readdir: () => [], readFile: () => { throw new Error('ENOENT'); } });
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.value, null);
});

test('readCpuFreqMhz reads per-cpu scaling_cur_freq in MHz', () => {
  const res = readCpuFreqMhz({
    cpus: [0, 1],
    readFile: (path) => {
      if (path.includes('cpu0/cpufreq/scaling_cur_freq')) return '3900000\n';
      if (path.includes('cpu1/cpufreq/scaling_cur_freq')) return '3700000\n';
      if (path.includes('cpu0/cpufreq/base_frequency')) return '2300000\n';
      throw new Error('ENOENT');
    },
  });
  assert.equal(res.status, 'measured');
  assert.equal(res.value, 3800);
  assert.equal(res.unit, 'MHz');
});

test('evaluateThermalFreqStatus classifies nominal, freq drift, thermal elevated, and unavailable', () => {
  assert.equal(
    evaluateThermalFreqStatus({ startTempC: null, endTempC: null, startFreqMhz: null, endFreqMhz: null }).status,
    'sensor_unavailable'
  );
  assert.equal(
    evaluateThermalFreqStatus({ startTempC: 65, endTempC: 91, startFreqMhz: 3800, endFreqMhz: 3750 }).status,
    'thermal_elevated'
  );
  assert.equal(
    evaluateThermalFreqStatus({ startTempC: 65, endTempC: 70, startFreqMhz: 3900, endFreqMhz: 3100 }).status,
    'freq_drift_observed'
  );
  assert.equal(
    evaluateThermalFreqStatus({ startTempC: 68, endTempC: 72, startFreqMhz: 3850, endFreqMhz: 3800 }).status,
    'nominal'
  );
});

test('parsePsiText and computePsiDelta calculate stall percentages over elapsed window', () => {
  const start = parsePsiText('some avg10=0.00 avg60=0.00 avg300=0.00 total=1000000\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=200000\n');
  const end = parsePsiText('some avg10=1.20 avg60=0.50 avg300=0.20 total=1500000\nfull avg10=0.10 avg60=0.05 avg300=0.02 total=300000\n');
  const delta = computePsiDelta(start, end, 10_000);
  assert.equal(delta.someUs, 500_000);
  assert.equal(delta.somePct, 5);
  assert.equal(delta.fullPct, 1);
});

test('parseInterruptsText, parseSoftirqsText, and computeIrqDelta measure IRQ/SoftIRQ deltas', () => {
  const intr1 = parseInterruptsText('           CPU0       CPU1\nLOC:       1000       2000   Local timer interrupts\nRES:        100        200   Rescheduling interrupts\n');
  const intr2 = parseInterruptsText('           CPU0       CPU1\nLOC:       2000       4000   Local timer interrupts\nRES:        250        350   Rescheduling interrupts\n');
  const soft1 = parseSoftirqsText('                    CPU0       CPU1\nNET_RX:              500        600\nTIMER:              1000       1200\n');
  const soft2 = parseSoftirqsText('                    CPU0       CPU1\nNET_RX:             1500       1600\nTIMER:              1500       1700\n');
  const delta = computeIrqDelta({ interrupts: intr1, softirqs: soft1 }, { interrupts: intr2, softirqs: soft2 }, 10);
  assert.equal(delta.interruptsDelta, 3300);
  assert.equal(delta.interruptsPerSec, 330);
  assert.equal(delta.softirqsDelta, 3000);
  assert.equal(delta.netRxSoftirqsPerSec, 200);
});
