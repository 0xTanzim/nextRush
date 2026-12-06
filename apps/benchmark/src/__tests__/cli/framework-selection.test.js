import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PROFILES } from '../../../catalog/profiles.js';
import { selectFrameworkIds } from '../../cli/framework-selection.js';
import { resolveRunInvocation } from '../../cli/run-plan.js';

const frameworks = {
  'raw-node': { name: 'Raw Node.js' },
  'nextrush-v4': { name: 'NextRush v4', isTarget: true },
  fastify: { name: 'Fastify' },
};
const defaultFrameworks = ['raw-node', 'nextrush-v4', 'fastify'];

for (const profileName of ['standard', 'full', 'modern', 'stress']) {
  test(`${profileName} profile defaults to all comparison frameworks`, () => {
    assert.deepEqual(
      selectFrameworkIds({ args: {}, comparison: true, frameworks, defaultFrameworks }),
      defaultFrameworks
    );
  });
}

test('explicit framework selection stays single-framework', () => {
  assert.deepEqual(
    selectFrameworkIds({
      args: { framework: 'fastify' },
      frameworks,
      defaultFrameworks,
    }),
    ['fastify']
  );
});

test('quick profile remains NextRush-only when no framework is specified', () => {
  assert.deepEqual(
    selectFrameworkIds({ args: {}, frameworks, defaultFrameworks }),
    ['nextrush-v4']
  );
});

test('the quick default is whichever entry the catalog flags as the target, not a hard-coded id', () => {
  const custom = { baseline: { name: 'Base' }, mine: { name: 'Mine', isTarget: true } };
  assert.deepEqual(selectFrameworkIds({ args: {}, frameworks: custom }), ['mine']);
  assert.deepEqual(selectFrameworkIds({ args: {}, frameworks: { only: {} } }), ['only']);
});

test('explicit framework set stays targeted and ordered', () => {
  assert.deepEqual(
    selectFrameworkIds({
      args: { frameworks: 'nextrush-v4, raw-node' },
      frameworks,
      defaultFrameworks,
    }),
    ['nextrush-v4', 'raw-node']
  );
});

test('--rt bun includes raw-bun and --rt node selects default Node targets', () => {
  const mixed = {
    'raw-node': { runtime: 'node' },
    'nextrush-v4': { runtime: 'node' },
    'raw-bun': { runtime: 'bun' },
    'nextrush-bun': { runtime: 'bun' },
  };
  assert.deepEqual(
    selectFrameworkIds({ args: { rt: 'bun' }, frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    ['raw-bun', 'nextrush-bun']
  );
  assert.deepEqual(
    selectFrameworkIds({ args: { rt: 'node' }, frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    ['raw-node', 'nextrush-v4']
  );
  assert.throws(
    () => selectFrameworkIds({ args: { rt: 'binary' }, frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    /No registered targets for --rt binary/
  );
});

test('comparison profiles are exactly the ones the catalog flags, and every publishable profile compares frameworks', () => {
  const flagged = Object.entries(PROFILES).filter(([, p]) => p.comparison === true).map(([id]) => id).sort();
  assert.deepEqual(flagged, ['full', 'modern', 'standard', 'stress']);
  for (const [id, profile] of Object.entries(PROFILES)) {
    if (profile.publishable) assert.equal(profile.comparison, true, `${id} is publishable but would run a single target`);
  }
});

test('the modern profile resolves to the full default comparison set, not one framework', () => {
  const plan = resolveRunInvocation({ profile: 'modern', suite: 'core' }, { driverAvailable: () => true });
  assert.ok(plan.frameworkIds.length > 1, `modern selected ${plan.frameworkIds.join(',')}`);
});
