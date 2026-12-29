import { describe, expect, it } from 'vitest';
import { ResponseState } from '../response-state.js';

describe('HeaderList.remove multi-flag invariants and O(n) compaction', () => {
  it('retains hasMultiHeaders when __proto__ remains after removing another header', () => {
    const state = new ResponseState();
    state.set('__proto__', 'safe');
    state.set('x-temp', '1');
    expect(state.hasMultiHeaders()).toBe(true);

    state.removeHeader('x-temp');
    expect(state.hasMultiHeaders()).toBe(true);
    expect(state.getHeader('__proto__')).toBe('safe');

    state.removeHeader('__proto__');
    expect(state.hasMultiHeaders()).toBe(false);
  });

  it('clears hasMultiHeaders when the sole duplicated header is removed', () => {
    const state = new ResponseState();
    state.append('X-Dup', '1');
    state.append('x-dup', '2');
    state.set('x-single', 'ok');
    expect(state.hasMultiHeaders()).toBe(true);

    state.removeHeader('x-dup');
    expect(state.hasMultiHeaders()).toBe(false);
    expect(state.getHeader('x-single')).toBe('ok');
  });

  it('preserves remaining headers and multi flag when removing from a large multi-header list', () => {
    const state = new ResponseState();
    state.append('set-cookie', 'a=1');
    state.append('set-cookie', 'b=2');
    for (let i = 0; i < 256; i++) {
      state.set(`x-hdr-${String(i)}`, String(i));
    }

    state.removeHeader('x-hdr-100');
    expect(state.getHeader('x-hdr-100')).toBeUndefined();
    expect(state.getHeader('x-hdr-0')).toBe('0');
    expect(state.getHeader('x-hdr-255')).toBe('255');
    expect(state.hasMultiHeaders()).toBe(true);
  });
});
