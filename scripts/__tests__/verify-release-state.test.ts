import { describe, expect, it } from 'bun:test';
import { classifyNpmViewError } from '../verify-release-state.ts';

describe('classifyNpmViewError', () => {
  it('classifies E404 / registry-missing output as not-found', () => {
    expect(
      classifyNpmViewError({
        stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@nextrush%2fnew-pkg",
      }),
    ).toEqual({ status: 'not-found' });

    expect(
      classifyNpmViewError({
        stderr: "'@nextrush/new-pkg@latest' is not in this registry.",
      }),
    ).toEqual({ status: 'not-found' });
  });

  it('classifies timeout, DNS, and transient network errors as indeterminate (never not-found)', () => {
    const timedOut = classifyNpmViewError({ killed: true, message: 'Command timed out' });
    expect(timedOut.status).toBe('indeterminate');
    if (timedOut.status === 'indeterminate') {
      expect(timedOut.reason).toContain('timed out');
    }

    const offline = classifyNpmViewError({
      code: 'ENOTFOUND',
      stderr: 'npm error code ENOTFOUND\nnpm error syscall getaddrinfo',
    });
    expect(offline.status).toBe('indeterminate');

    const empty = classifyNpmViewError(new Error('ETIMEDOUT'));
    expect(empty.status).toBe('indeterminate');
  });
});
