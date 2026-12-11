import { describe, expect, it } from 'vitest';
import { HeaderList, isHeaderField, sameHeaderName, specialHeaderMask } from '../outgoing-headers';

describe('Adversarial overhaul — RFC 9110 header name comparison (AO-02)', () => {
  it('does not collide distinct RFC 9110 tchar symbols that differ only by bit 0x20', () => {
    expect(sameHeaderName('X-A^B', 'X-A~B')).toBe(false);
    expect(sameHeaderName('X-A~B', 'X-A^B')).toBe(false);
    expect(sameHeaderName('X-A`B', 'X-A@B')).toBe(false);
    expect(sameHeaderName('X-Test^1', 'X-Test~1')).toBe(false);
    expect(sameHeaderName('Content-Type', 'content-type')).toBe(true);
    expect(sameHeaderName('X-Custom_1', 'x-custom_1')).toBe(true);
    expect(isHeaderField('X-A^B', 'x-a~b', 0x78)).toBe(false);
    expect(specialHeaderMask('Content-Type')).not.toBe(0);
    expect(specialHeaderMask('C^ntent-Type')).toBe(0);
  });

  it('HeaderList stores X-A^B and X-A~B independently without overwriting', () => {
    const list = new HeaderList();
    list.set('X-A^B', 'caret');
    list.set('X-A~B', 'tilde');

    expect(list.count).toBe(2);
    expect(list.get('X-A^B')).toBe('caret');
    expect(list.get('X-A~B')).toBe('tilde');
    expect(list.get('x-a^b')).toBe('caret');
    expect(list.get('x-a~b')).toBe('tilde');

    list.remove('X-A^B');
    expect(list.count).toBe(1);
    expect(list.get('X-A^B')).toBeUndefined();
    expect(list.get('X-A~B')).toBe('tilde');
  });
});
