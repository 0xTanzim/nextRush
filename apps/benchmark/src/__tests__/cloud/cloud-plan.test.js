import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCloudPlan, cloudTags, isExpired, parsePricePerHour, userDataFor } from '../../cloud/cloud-plan.js';

const base = {
  region: 'ap-southeast-1',
  instanceType: 'c5.xlarge',
  pricePerHour: 0.196,
  maxHours: 3,
  maxUsd: 10,
  runId: 'nb-20261206-0900',
  now: new Date('2026-12-06T09:00:00.000Z'),
  sshCidrs: ['103.73.225.222/32', '103.73.225.223/32'],
};

test('a plan states the worst-case cost and the exact resources it will create', () => {
  const plan = buildCloudPlan(base);

  assert.equal(plan.schema, 'nextrush-benchmark-cloud-plan/v1');
  assert.equal(plan.estimatedMaxUsd, 0.59);
  assert.equal(plan.expiresAt, '2026-12-06T12:00:00.000Z');
  assert.deepEqual(plan.resources.map((r) => r.type), [
    'vpc',
    'subnet',
    'internet-gateway',
    'route',
    'security-group',
    'key-pair',
    'instance',
  ]);
  assert.deepEqual(plan.securityGroup.ingress.map((rule) => rule.cidr), ['103.73.225.222/32', '103.73.225.223/32']);
});

test('a plan that could cost more than the cap is refused before anything is created', () => {
  assert.throws(
    () => buildCloudPlan({ ...base, maxHours: 100, maxUsd: 10 }),
    (error) => error.code === 'E_CLOUD_BUDGET' && /19\.6/.test(error.message) && /--max-hours/.test(error.fix)
  );
});

test('a cap above the user budget ceiling of 30 USD is refused, and 30 itself is allowed', () => {
  assert.equal(buildCloudPlan({ ...base, maxUsd: 30 }).maxUsd, 30);
  assert.throws(() => buildCloudPlan({ ...base, maxUsd: 31 }), (error) => error.code === 'E_CLOUD_BUDGET_CEILING');
});

test('a missing or non-positive price is refused instead of guessed', () => {
  for (const bad of [undefined, null, 0, -1, Number.NaN]) {
    assert.throws(() => buildCloudPlan({ ...base, pricePerHour: bad }), (e) => e.code === 'E_CLOUD_PRICE', String(bad));
  }
});

test('an SSH rule open to the world, to a range, or to nothing is refused', () => {
  for (const cidr of ['0.0.0.0/0', '::/0', '10.0.0.0/8', 'anywhere', '103.73.225.0/24']) {
    assert.throws(() => buildCloudPlan({ ...base, sshCidrs: ['103.73.225.222/32', cidr] }), (e) => e.code === 'E_CLOUD_SSH_CIDR', cidr);
  }
});

test('no SSH address, or more than eight, is refused so the rule list stays reviewable', () => {
  assert.throws(() => buildCloudPlan({ ...base, sshCidrs: [] }), (e) => e.code === 'E_CLOUD_SSH_CIDR');
  const many = Array.from({ length: 9 }, (_, i) => `203.0.113.${i + 1}/32`);
  assert.throws(() => buildCloudPlan({ ...base, sshCidrs: many }), (e) => e.code === 'E_CLOUD_SSH_CIDR');
});

test('duplicate SSH addresses are collapsed', () => {
  const plan = buildCloudPlan({ ...base, sshCidrs: ['203.0.113.5/32', '203.0.113.5/32'] });
  assert.equal(plan.securityGroup.ingress.length, 1);
});

test('every resource carries the run tag, runtime tag, and an expiry so a sweep can find it', () => {
  const tags = cloudTags(base);
  assert.deepEqual(tags, {
    'nextrush-bench': 'true',
    'nextrush-bench:run': 'nb-20261206-0900',
    'nextrush-bench:expires': '2026-12-06T12:00:00.000Z',
    'nextrush-bench:runtime': 'node',
  });
  assert.equal(cloudTags({ ...base, runtime: 'bun' })['nextrush-bench:runtime'], 'bun');
  assert.throws(() => buildCloudPlan({ ...base, runtime: 'deno' }), (e) => e.code === 'E_CLOUD_RUNTIME');
});

test('the instance terminates itself at the deadline even if this tool never returns', () => {
  const data = userDataFor({ ttlMinutes: 180 });
  assert.match(data, /shutdown -h \+180/);
  assert.ok(data.startsWith('#!/bin/bash'));
});

test('isExpired compares the tag with the clock and treats a malformed tag as expired', () => {
  const now = new Date('2026-12-06T13:00:00.000Z');
  assert.equal(isExpired('2026-12-06T12:00:00.000Z', now), true);
  assert.equal(isExpired('2026-12-06T14:00:00.000Z', now), false);
  assert.equal(isExpired('garbage', now), true);
  assert.equal(isExpired(undefined, now), true);
});

test('the price is read from the AWS price list and a missing price is null', () => {
  const entry = JSON.stringify({
    terms: { OnDemand: { a: { priceDimensions: { b: { pricePerUnit: { USD: '0.1960000000' } } } } } },
  });
  assert.equal(parsePricePerHour([entry]), 0.196);
  assert.equal(parsePricePerHour([]), null);
  assert.equal(parsePricePerHour(['{}']), null);
});
