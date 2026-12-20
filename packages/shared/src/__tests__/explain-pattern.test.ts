import { describe, expect, it } from 'vitest';
import {
  collectCollapsedDuplicatePaths,
  matchExplainPattern,
  matchesPatternCaseInsensitive,
} from '../text';

describe('matchExplainPattern', () => {
  it('matches static, parameter, and wildcard patterns while respecting trailing slashes', () => {
    expect(matchExplainPattern('/users/:id', '/users/42')).toEqual({ id: '42' });
    expect(matchExplainPattern('/users/:id', '/users/42/')).toBeNull();
    expect(matchExplainPattern('/files/*', '/files/a/b/c.txt')).toEqual({ '*': 'a/b/c.txt' });
    expect(matchExplainPattern('/files/*path', '/files/a/b')).toEqual({ '*': 'a/b' });
    expect(matchExplainPattern('/', '/')).toEqual({});
    expect(matchExplainPattern('/a/b', '/a')).toBeNull();
  });

  it('defines __proto__ parameter as an own data property without prototype pollution', () => {
    const matched = matchExplainPattern('/x/:__proto__', '/x/evil');
    expect(matched).not.toBeNull();
    expect(Object.hasOwn(matched!, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(matched!, '__proto__')?.value).toBe('evil');
    expect(Object.getPrototypeOf(matched!)).toBe(Object.prototype);
  });
});

describe('matchesPatternCaseInsensitive', () => {
  it('returns true only when pattern matches case-insensitively with at least one case difference', () => {
    expect(matchesPatternCaseInsensitive('/Users/:id', '/users/42')).toBe(true);
    expect(matchesPatternCaseInsensitive('/users/:id', '/users/42')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/:id', '/USERS/42')).toBe(true);
    expect(matchesPatternCaseInsensitive('/Files/*', '/files/a/b')).toBe(true);
    expect(matchesPatternCaseInsensitive('/files/*', '/files/a/b')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users/:id', '/posts/42')).toBe(false);
    expect(matchesPatternCaseInsensitive('/users', '/Users/extra')).toBe(false);
  });
});

describe('collectCollapsedDuplicatePaths', () => {
  it('yields single-segment and multi-segment adjacent duplicate collapses lazily in (w, i) order', () => {
    expect([...collectCollapsedDuplicatePaths('/api/api/users')]).toEqual(['/api/users']);
    expect([...collectCollapsedDuplicatePaths('/v1/api/v1/api/users')]).toEqual(['/v1/api/users']);
    expect([...collectCollapsedDuplicatePaths('/users/profile')]).toEqual([]);
    expect([...collectCollapsedDuplicatePaths('/')]).toEqual([]);

    const iter = collectCollapsedDuplicatePaths('/' + Array(200).fill('a').join('/'));
    expect(iter.next().value).toBe('/' + Array(199).fill('a').join('/'));
  });
});
