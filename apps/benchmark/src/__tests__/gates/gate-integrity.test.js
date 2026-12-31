import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { registerDriver, unregisterDriver } from '../../drivers/index.js';
import { derivePublishable, withRecomputedPublishable } from '../../gates/publishable.js';
import { STORED_REPORT_SCHEMA } from '../../report/report-validation.js';
import { makePublishableConfig, multiFrameworkResults, resultsWithTimeouts } from './publishable-fixtures.js';

const single = resultsWithTimeouts(0);

test('control: the compliant fixture is publishable, so every failure below is caused by its one planted violation', () => {
  const singleOutcome = derivePublishable(makePublishableConfig(), single);
  assert.equal(singleOutcome.publishable, true);
  assert.equal(singleOutcome.reason, null);
  assert.equal(singleOutcome.positionBalance.balanced, true);
  assert.equal(singleOutcome.evidenceStrength, 'confirmatory');

  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['raw-node', 'nextrush-node'] : ['nextrush-node', 'raw-node'],
  }));
  const multiOutcome = derivePublishable(
    makePublishableConfig({ positionControl: 'rotated', runs: 8, positionLog }),
    multiFrameworkResults(0, 8)
  );
  assert.equal(multiOutcome.publishable, true);
  assert.equal(multiOutcome.reason, null);
  assert.equal(multiOutcome.positionBalance.balanced, true);
});

for (const profile of ['quick', 'verify', 'stress']) {
  test(`G3: a run under the non-publishable "${profile}" profile is never publishable, even with full-scale overrides`, () => {
    const config = makePublishableConfig({ profile, profilePublishable: false });
    const outcome = derivePublishable(config, single);
    assert.equal(outcome.publishable, false);
    assert.match(outcome.reason, new RegExp(`"${profile}" profile`));
  });
}

test('G3: a missing profile record fails closed instead of passing by omission', () => {
  const config = makePublishableConfig();
  delete config.profilePublishable;
  delete config.profile;
  const outcome = derivePublishable(config, single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /profile/i);
});

test('G4: a multi-framework run whose parity pre-flight was skipped is not publishable', () => {
  const config = makePublishableConfig({
    positionControl: 'rotated',
    runs: 4,
    parity: { validated: false, passed: false, skippedReason: '--no-validate was passed', failures: [] },
  });
  const outcome = derivePublishable(config, multiFrameworkResults());
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /parity/i);
  assert.match(outcome.reason, /--no-validate/);
});

test('G4: a multi-framework run with parity failures recorded is not publishable', () => {
  const config = makePublishableConfig({
    positionControl: 'rotated',
    runs: 4,
    parity: { validated: true, passed: false, failures: ['hello-world: body differs'] },
  });
  const outcome = derivePublishable(config, multiFrameworkResults());
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /parity/i);
});

test('G4: a multi-framework run with no parity record at all fails closed', () => {
  const config = makePublishableConfig({ positionControl: 'rotated', runs: 4 });
  delete config.parity;
  const outcome = derivePublishable(config, multiFrameworkResults());
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /parity/i);
});

test('G4: a single-framework run needs no cross-server parity', () => {
  const config = makePublishableConfig({
    parity: { validated: false, passed: false, skippedReason: 'single-framework run', failures: [] },
  });
  assert.equal(derivePublishable(config, single).publishable, true);
});

afterEach(() => {
  unregisterDriver('fallback-toy');
});

test('G4: a non-publishable fallback driver is rejected', () => {
  registerDriver({ id: 'fallback-toy', run: async () => ({ rps: 1 }), capabilities: { publishable: false } });
  const outcome = derivePublishable(makePublishableConfig({ tool: 'fallback-toy' }), single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /fallback-toy/);
});

test('G4: a missing tool record fails closed', () => {
  const config = makePublishableConfig();
  delete config.tool;
  const outcome = derivePublishable(config, single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /tool/i);
});

test('G4: stale dist/ output makes a run non-publishable and names the packages', () => {
  const config = makePublishableConfig({
    buildFreshness: { checked: true, packageCount: 10, staleCount: 2, stale: ['@nextrush/router', '@nextrush/runtime'] },
  });
  const outcome = derivePublishable(config, single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /@nextrush\/router/);
  assert.match(outcome.reason, /pnpm build/);
});

test('G4: a run that never checked build freshness fails closed', () => {
  const config = makePublishableConfig();
  delete config.buildFreshness;
  const outcome = derivePublishable(config, single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /build/i);

  const unchecked = derivePublishable(
    makePublishableConfig({ buildFreshness: { checked: false, staleCount: 0 } }),
    single
  );
  assert.equal(unchecked.publishable, false);
});

test('G1: a missing start-of-run load average fails closed instead of passing by omission', () => {
  const config = makePublishableConfig();
  delete config.hostLoadAvgAtStart;
  const outcome = derivePublishable(config, single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /load average/i);
});

test('G1: a busy host at run start is not publishable', () => {
  const outcome = derivePublishable(makePublishableConfig({ hostLoadAvgAtStart: 3.92 }), single);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /3\.92/);
});

test('M2: a recorded diagnostic-saturation run stays non-publishable when its report is regenerated', () => {
  const report = {
    schemaVersion: STORED_REPORT_SCHEMA,
    publishable: false,
    profile: 'full',
    tool: 'wrk',
    configuration: makePublishableConfig({ diagnosticSaturation: true }),
    results: single,
  };
  const regenerated = withRecomputedPublishable(report);
  assert.equal(regenerated.publishable, false);
  assert.match(regenerated.publishableReason, /diagnostic/i);
});

test('M2: regeneration reads the tool from the report when the configuration predates the field', () => {
  registerDriver({ id: 'fallback-toy', run: async () => ({ rps: 1 }), capabilities: { publishable: false } });
  const configuration = makePublishableConfig();
  delete configuration.tool;
  const regenerated = withRecomputedPublishable({
    schemaVersion: STORED_REPORT_SCHEMA,
    publishable: true,
    tool: 'fallback-toy',
    configuration,
    results: single,
  });
  assert.equal(regenerated.publishable, false);
  assert.match(regenerated.publishableReason, /fallback-toy/);
});

test('M2: regeneration reads the profile name from the report when the configuration predates the field', () => {
  const configuration = makePublishableConfig({ profilePublishable: false });
  delete configuration.profile;
  const regenerated = withRecomputedPublishable({
    schemaVersion: STORED_REPORT_SCHEMA,
    publishable: true,
    profile: 'verify',
    configuration,
    results: single,
  });
  assert.equal(regenerated.publishable, false);
  assert.match(regenerated.publishableReason, /"verify" profile/);
});
