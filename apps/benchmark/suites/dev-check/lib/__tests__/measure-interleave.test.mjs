import assert from 'node:assert/strict';
import { test } from 'node:test';

import { interleaveArms, shuffleInPlace } from '../stages/measure.mjs';

test('interleaveArms alternates forward and reverse arm order across rounds', () => {
  const seen = [];
  const arms = [
    ['post', 'f-post', {}],
    ['postHono', 'f-hono', {}],
  ];
  const collected = interleaveArms(arms, 3, (file, env) => {
    seen.push([file, env]);
    return { us: seen.length };
  });
  assert.deepEqual(
    seen.map(([f]) => f),
    ['f-post', 'f-hono', 'f-hono', 'f-post', 'f-post', 'f-hono']
  );
  assert.deepEqual(collected.post.map((r) => r.us), [1, 4, 5]);
  assert.deepEqual(collected.postHono.map((r) => r.us), [2, 3, 6]);
});

test('shuffleInPlace performs Fisher-Yates shuffle without dropping or duplicating elements', () => {
  const items = ['raw', 'hono', 'nr', 'nr0'];
  const seq = [0, 1, 0];
  const out = shuffleInPlace([...items], (n) => {
    const v = seq.shift() ?? 0;
    return v % n;
  });
  assert.equal(out.length, items.length);
  assert.deepEqual([...out].sort(), [...items].sort());
  assert.notDeepEqual(out, items);
});
