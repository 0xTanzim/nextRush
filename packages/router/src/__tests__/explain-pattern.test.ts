import { describe, expect, it } from 'vitest';
import { matchesPatternCaseInsensitive } from '../explain-pattern';

describe('matchesPatternCaseInsensitive', () => {
  it('returns true only when pattern matches case-insensitively with at least one case difference', () => {
    expect(matchesPatternCaseInsensitive('/Users/:id', '/users/42')).toBe(true);
    expect(matchesPatternCaseInsensitive('/users/:id', '/users/42')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/:id', '/USERS/42')).toBe(true);
    expect(matchesPatternCaseInsensitive('/Files/*', '/files/a/b')).toBe(true);
    expect(matchesPatternCaseInsensitive('/files/*', '/files/a/b')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/:id', '/posts/42')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users', '/Users/extra')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/list', '/users/other')).toBe(false);
  });
});
