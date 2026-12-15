import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetUnrecognizedSuffixWarning, validateDomain } from '../validation.js';

describe('SEC-18: publicSuffixList injection point', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetUnrecognizedSuffixWarning();
  });

  it('does not throw on an unrecognized multi-label domain, only warns', () => {
    resetUnrecognizedSuffixWarning();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const result = validateDomain('tenant.some-unrecognized-platform.example');

    expect(result).toEqual({ valid: true, errors: [] });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[@nextrush/cookies] Domain "tenant.some-unrecognized-platform.example" has an unrecognized public suffix. ' +
        'Supply a publicSuffixList entry if this is a shared-hosting domain, or ' +
        'ignore if this is expected. See the README for the publicSuffixList option.'
    );
  });

  it('warns exactly once per unrecognized suffix value passed to validateDomain', () => {
    resetUnrecognizedSuffixWarning();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    validateDomain('a.totally-unknown-suffix.example');
    validateDomain('a.totally-unknown-suffix.example');
    validateDomain('b.totally-unknown-suffix.example');

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[@nextrush/cookies] Domain "a.totally-unknown-suffix.example" has an unrecognized public suffix. ' +
        'Supply a publicSuffixList entry if this is a shared-hosting domain, or ' +
        'ignore if this is expected. See the README for the publicSuffixList option.'
    );
  });
});
