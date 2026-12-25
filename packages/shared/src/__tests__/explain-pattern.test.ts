import { describe, expect, it } from 'vitest';
import { collectCollapsedDuplicatePaths } from '../text';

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
