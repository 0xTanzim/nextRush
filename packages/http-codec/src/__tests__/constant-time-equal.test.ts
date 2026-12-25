import { describe, expect, it } from 'vitest';
import { assert, property, string } from 'fast-check';
import { constantTimeEqual } from '../encoding';

describe('constantTimeEqual', () => {
  it.each([
    ['', '', true], ['same', 'same', true], ['prefix', 'prefix!', false],
    ['a', 'longer', false], ['x', 'y', false], ['😀', '😀', true],
    ['\ud800', '\ud800', true], ['a'.repeat(4096), 'a'.repeat(4096), true],
    ['abc', 'xbc', false], ['abc', 'axc', false], ['abc', 'abx', false],
  ])('compares %j and %j', (a, b, expected) => {
    expect(constantTimeEqual(a, b)).toBe(expected);
  });

  it('matches strict string equality for arbitrary UTF-16 strings', async () => {
    await assert(property(string(), string(), (a, b) => constantTimeEqual(a, b) === (a === b)));
  });
});
