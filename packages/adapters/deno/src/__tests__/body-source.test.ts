import { EmptyBodySource as RuntimeEmptyBodySource } from '@nextrush/runtime/core';
import { describe, expect, it } from 'vitest';
import { EmptyBodySource } from '../index';

describe('F-04a — shared WebBodySource reuse', () => {
  it('EmptyBodySource is the shared runtime EmptyBodySource', () => {
    expect(EmptyBodySource).toBe(RuntimeEmptyBodySource);
  });
});
