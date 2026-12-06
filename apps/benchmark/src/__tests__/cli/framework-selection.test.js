import assert from 'node:assert/strict';
import { test } from 'node:test';

import { selectFrameworkIds } from '../../cli/framework-selection.js';

const frameworks = {
  'raw-node': { name: 'Raw Node.js' },
  'nextrush-v4': { name: 'NextRush v4', isTarget: true },
  fastify: { name: 'Fastify' },
};
const defaultFrameworks = ['raw-node', 'nextrush-v4', 'fastify'];

for (const profileName of ['standard', 'full', 'stress']) {
  test(`${profileName} profile defaults to all comparison frameworks`, () => {
    assert.deepEqual(
      selectFrameworkIds({ args: {}, profileName, frameworks, defaultFrameworks }),
      defaultFrameworks
    );
  });
}

test('explicit framework selection stays single-framework', () => {
  assert.deepEqual(
    selectFrameworkIds({
      args: { framework: 'fastify' },
      profileName: 'standard',
      frameworks,
      defaultFrameworks,
    }),
    ['fastify']
  );
});

test('quick profile remains NextRush-only when no framework is specified', () => {
  assert.deepEqual(
    selectFrameworkIds({ args: {}, profileName: 'quick', frameworks, defaultFrameworks }),
    ['nextrush-v4']
  );
});

test('the quick default is whichever entry the catalog flags as the target, not a hard-coded id', () => {
  const custom = { baseline: { name: 'Base' }, mine: { name: 'Mine', isTarget: true } };
  assert.deepEqual(selectFrameworkIds({ args: {}, profileName: 'quick', frameworks: custom }), ['mine']);
  assert.deepEqual(selectFrameworkIds({ args: {}, profileName: 'quick', frameworks: { only: {} } }), ['only']);
});

test('explicit framework set stays targeted and ordered', () => {
  assert.deepEqual(
    selectFrameworkIds({
      args: { frameworks: 'nextrush-v4, raw-node' },
      profileName: 'full',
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
    selectFrameworkIds({ args: { rt: 'bun' }, profileName: 'modern', frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    ['raw-bun', 'nextrush-bun']
  );
  assert.deepEqual(
    selectFrameworkIds({ args: { rt: 'node' }, profileName: 'quick', frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    ['raw-node', 'nextrush-v4']
  );
  assert.throws(
    () => selectFrameworkIds({ args: { rt: 'binary' }, profileName: 'quick', frameworks: mixed, defaultFrameworks: ['raw-node', 'nextrush-v4'] }),
    /No registered targets for --rt binary/
  );
});
