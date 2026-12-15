import { describe, expect, it } from 'vitest';
import { createGcfHandler, createGoogleHandler } from '../index';

describe('createGcfHandler (P4-1 platform-named alias)', () => {
  it('is the same function reference as createGoogleHandler', () => {
    expect(createGcfHandler).toBe(createGoogleHandler);
  });
});
