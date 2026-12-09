import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PROFILES } from '../../../catalog/profiles.js';

test('all profiles define the warmup/cooldown/pause fields', () => {
  const requiredFields = ['warmupDuration', 'scenarioWarmupDuration', 'cooldownMs', 'pauseBetweenTestsMs'];

  for (const [name, p] of Object.entries(PROFILES)) {
    for (const field of requiredFields) {
      assert.ok(field in p, `Profile "${name}" is missing "${field}"`);
      assert.ok(p[field] !== undefined, `Profile "${name}" has undefined "${field}"`);
    }
  }
});

test('every profile declares whether it is publishable', () => {
  for (const [name, p] of Object.entries(PROFILES)) {
    assert.equal(typeof p.publishable, 'boolean', `Profile "${name}" must declare publishable: true|false`);
  }
});
