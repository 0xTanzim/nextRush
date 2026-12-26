import { describe, expect, it } from 'vitest';
import { requestTargetFromUrl } from '../request-target';

describe('requestTargetFromUrl — agreement with URL on ordinary targets', () => {
  it.each([
    ['https://h/a/b', '/a/b', ''],
    ['https://h/a/b?x=1', '/a/b', '?x=1'],
    ['https://h/a/b?x=1&y=2', '/a/b', '?x=1&y=2'],
    ['https://h/', '/', ''],
    ['https://h', '/', ''],
    ['http://h:8080/a?b=1', '/a', '?b=1'],
    ['https://[::1]:8080/a?b=1', '/a', '?b=1'],
    ['https://h?x=1', '/', '?x=1'],
    ['https://h#frag', '/', ''],
    ['https://h/a#frag', '/a', ''],
    ['https://h/a?x=1#frag', '/a', '?x=1'],
    ['https://h/a/b/', '/a/b/', ''],
    ['https://h//a//b', '//a//b', ''],
    ['https://h/a%20b', '/a%20b', ''],
    ['https://h/a?b?c', '/a', '?b?c'],
    ['https://h/a#f?x', '/a', ''],
    ['/a/b?x=1', '/a/b', '?x=1'],
    ['/a/b', '/a/b', ''],
    ['', '/', ''],
    ['?x=1', '/', '?x=1'],
  ])('%s → path %s, search %s', (url, path, search) => {
    expect(requestTargetFromUrl(url)).toEqual({ path, search });
  });

  it('agrees with URL wherever URL has nothing to re-encode', () => {
    for (const url of [
      'https://h/Users/Alice?Q=1',
      'https://h/a%2Fb/c?d=%20',
      'https://h/a-b_c.d~e!f*g(h)i?j=k',
      'https://h/%7Ea/b?x=%41',
    ]) {
      const parsed = new URL(url);
      expect(requestTargetFromUrl(url)).toEqual({
        path: parsed.pathname,
        search: parsed.search,
      });
    }
  });

  it('publishes bytes URL would percent-encode exactly as they arrived', () => {
    expect(requestTargetFromUrl('https://h/stra\u00dfe')).toEqual({
      path: '/stra\u00dfe',
      search: '',
    });
    expect(requestTargetFromUrl('https://h/a<b')).toEqual({ path: '/a<b', search: '' });
    expect(requestTargetFromUrl('https://h/a{b}')).toEqual({ path: '/a{b}', search: '' });
    expect(requestTargetFromUrl('https://h/?x=\u00fc')).toEqual({ path: '/', search: '?x=\u00fc' });
  });
});

describe('requestTargetFromUrl — a dot segment is preserved, not resolved', () => {
  it.each([
    'https://h/files/../admin',
    'https://h/files/./admin',
    'https://h/files/%2e%2e/admin',
    'https://h/files/.%2e/admin',
    'https://h/%2e%2e',
    'https://h/a/../b/../c',
    'https://h/files/..hidden',
    'https://h/archive.tar.gz',
  ])('leaves %s exactly as the client wrote it', (url) => {
    const target = url.slice('https://h'.length);
    expect(requestTargetFromUrl(url)).toEqual({ path: target, search: '' });
  });

  it('keeps an encoded dot segment that URL would have resolved away', () => {
    expect(requestTargetFromUrl('https://h/%7Ea/%2e%2E?x=%41')).toEqual({
      path: '/%7Ea/%2e%2E',
      search: '?x=%41',
    });
    expect(new URL('https://h/%7Ea/%2e%2E?x=%41').pathname).toBe('/');
  });

  it('keeps a dot segment out of the query string out of the way', () => {
    expect(requestTargetFromUrl('https://h/a/../b?next=/c/../d')).toEqual({
      path: '/a/../b',
      search: '?next=/c/../d',
    });
  });
});

describe('requestTargetFromUrl — bounds', () => {
  it.each([
    ['http://a@b@c/path', '/path', ''],
    ['http://[::1/path', '/', ''],
    ['http://[::1]:8080/ok?x=1#frag', '/ok', '?x=1'],
    ['http://example.com#frag?x=1', '/', ''],
  ])('parses absolute target authority safely: %s', (url, path, search) => {
    expect(requestTargetFromUrl(url)).toEqual({ path, search });
  });

  it('handles a very long target without reshaping it', () => {
    const path = `/${'segment/'.repeat(5000)}`;
    const url = `https://h${path}?x=1`;
    expect(requestTargetFromUrl(url)).toEqual({ path, search: '?x=1' });
  });

  it('handles a target with no authority and no path', () => {
    expect(requestTargetFromUrl('https://h?')).toEqual({ path: '/', search: '?' });
  });

  it('returns an empty search rather than the string "undefined" for a missing query', () => {
    const result = requestTargetFromUrl('https://h/a');
    expect(result.search).toBe('');
    expect(result.search.slice(1)).toBe('');
  });
});
