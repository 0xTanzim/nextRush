import { describe, expect, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/types';
import { StructuredError } from '../error';

describe('StructuredError', () => {
  it('sets schema, code, message, default status 500, optional cause, and NEXTRUSH_ERROR_BRAND', () => {
    const cause = new Error('root cause');
    const err = new StructuredError('TEST_ERR', 'something broke', { status: 422, cause });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(StructuredError);
    expect(err.name).toBe('StructuredError');
    expect(err.schema).toBe('nextrush.error.v1');
    expect(err.code).toBe('TEST_ERR');
    expect(err.message).toBe('something broke');
    expect(err.status).toBe(422);
    expect(err.cause).toBe(cause);
    expect(err[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.toJSON()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'TEST_ERR',
      code: 'TEST_ERR',
      message: 'something broke',
      status: 422,
    });

    const defaults = new StructuredError('DEFAULT_ERR', 'default status');
    expect(defaults.status).toBe(500);
    expect('cause' in defaults).toBe(false);
  });

  it('preserves subclass name and instanceof chain', () => {
    class CustomDomainError extends StructuredError {
      constructor(code: string, message: string, options?: { readonly status?: number; readonly cause?: unknown }) {
        super(code, message, options);
        this.name = 'CustomDomainError';
      }
    }

    const err = new CustomDomainError('CUSTOM_FAIL', 'domain error', { status: 400 });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(StructuredError);
    expect(err).toBeInstanceOf(CustomDomainError);
    expect(err.name).toBe('CustomDomainError');
    expect(err[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.toJSON()).toEqual({
      schema: 'nextrush.error.v1',
      error: 'CUSTOM_FAIL',
      code: 'CUSTOM_FAIL',
      message: 'domain error',
      status: 400,
    });
  });
});
