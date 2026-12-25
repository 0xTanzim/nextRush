import { describe, expect, it } from 'vitest';
import { matchExplainPattern } from '../explain-pattern';

describe('matchExplainPattern', () => {
  it('matches static, parameter, and wildcard patterns while respecting trailing slashes', () => {
    expect(matchExplainPattern('/users/:id', '/users/42')).toEqual({ id: '42' });
    expect(matchExplainPattern('/users/:id', '/users/42/')).toBeNull();
    expect(matchExplainPattern('/users/', '/users')).toBeNull();
    expect(matchExplainPattern('/files/*', '/files/a/b/c.txt')).toEqual({ '*': 'a/b/c.txt' });
    expect(matchExplainPattern('/files/*path', '/files/a/b')).toEqual({ '*': 'a/b' });
    expect(matchExplainPattern('/', '/')).toEqual({});
    expect(matchExplainPattern('/a/b', '/a')).toBeNull();
    expect(matchExplainPattern('/users/list', '/users/other')).toBeNull();
  });

  it('defines __proto__ parameter as an own data property without prototype pollution', () => {
    const matched = matchExplainPattern('/x/:__proto__', '/x/evil');
    expect(matched).not.toBeNull();
    expect(Object.hasOwn(matched!, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(matched!, '__proto__')?.value).toBe('evil');
    expect(Object.getPrototypeOf(matched!)).toBe(Object.prototype);
  });
});
