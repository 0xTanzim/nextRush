import { describe, expect, it } from 'vitest';
import { defineConfig } from '../index';

describe('independent follow-up: Map and Set identity', () => {
  it('preserves object-key identity for Maps while adding redaction hooks', () => {
    const key = { id: 'tenant-a' };
    const value = { secret: 'opaque' };
    const original = new Map([[key, value]]);
    const config = defineConfig(() => ({ lookup: original }));
    expect(config.lookup.get(key)).toBe(value);
  });

  it('preserves object identity for Set membership while adding redaction hooks', () => {
    const member = { id: 'tenant-a' };
    const original = new Set([member]);
    const config = defineConfig(() => ({ members: original }));
    expect(config.members.has(member)).toBe(true);
  });
});
