import { describe, expect, it } from 'vitest';
import { parseUrlEncoded } from '../utils/url-decode.js';

describe('urlencoded key[] array notation (BP-3)', () => {
  it('collects repeated key[] into an array', () => {
    expect(parseUrlEncoded('tags[]=js&tags[]=ts', true, 1000, 20)).toEqual({
      tags: ['js', 'ts'],
    });
    expect(parseUrlEncoded('tags[]=solo', true, 1000, 20)).toEqual({ tags: ['solo'] });
    expect(parseUrlEncoded('a[b][]=1&a[b][]=2', true, 1000, 20)).toEqual({
      a: { b: ['1', '2'] },
    });
    expect(parseUrlEncoded('items[0]=apple&items[1]=banana', true, 1000, 20)).toEqual({
      items: ['apple', 'banana'],
    });
    expect(parseUrlEncoded('user[name]=Alice&user[email]=a@b.com', true, 1000, 20)).toEqual({
      user: { name: 'Alice', email: 'a@b.com' },
    });
  });
});
