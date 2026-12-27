import { describe, expect, it } from 'vitest';
import {
  formatStandardIssuePath,
  formatStandardIssues,
  runStandardSchemaSyncOrAsync,
  type StandardSchemaResult,
  type StandardSchemaV1,
} from '../index.js';

describe('formatStandardIssuePath and formatStandardIssues', () => {
  it('formats absent, string, numeric, object-key, and prefixed paths', () => {
    expect(formatStandardIssuePath(undefined)).toBe('');
    expect(formatStandardIssuePath(undefined, 'body')).toBe('body');
    expect(formatStandardIssuePath(['user', 'name'])).toBe('user.name');
    expect(formatStandardIssuePath(['items', 0, { key: 'id' }])).toBe('items[0].id');
    expect(formatStandardIssuePath([0, 'title'], 'rows')).toBe('rows[0].title');
    expect(formatStandardIssuePath(['email'], 'body')).toBe('body.email');
    expect(formatStandardIssuePath([])).toBe('');
  });

  it('maps issue arrays to formatted path/message objects', () => {
    const formatted = formatStandardIssues(
      [
        { message: 'required', path: ['user', 'email'] },
        { message: 'bad index', path: ['items', 2, { key: 'qty' }] },
        { message: 'root failure' },
      ],
      'payload'
    );
    expect(formatted).toEqual([
      { path: 'payload.user.email', message: 'required' },
      { path: 'payload.items[2].qty', message: 'bad index' },
      { path: 'payload', message: 'root failure' },
    ]);
  });
});

describe('runStandardSchemaSyncOrAsync edge outcomes', () => {
  it('reports malformed issues when schema is invalid or returns non-array issues', () => {
    const invalidSchema = {} as unknown as StandardSchemaV1<unknown, unknown>;
    const invalidIssues = runStandardSchemaSyncOrAsync(
      invalidSchema,
      {},
      () => 'ok',
      (issues) => issues
    );
    expect(invalidIssues).toEqual([{ message: 'Schema validator returned a malformed result' }]);

    const nonArrayIssuesSchema: StandardSchemaV1<unknown, unknown> = {
      '~standard': {
        version: 1,
        vendor: 'bad-issues',
        validate: () => ({ issues: 'not-an-array' }) as unknown as StandardSchemaResult<unknown>,
      },
    };
    const badIssues = runStandardSchemaSyncOrAsync(
      nonArrayIssuesSchema,
      {},
      () => 'ok',
      (issues) => issues
    );
    expect(badIssues).toEqual([{ message: 'Schema validator returned a malformed result' }]);
  });

  it('passes through valid sync issue arrays directly to onIssues', () => {
    const issuesList = [{ message: 'too short', path: ['password'] }] as const;
    const schema: StandardSchemaV1<unknown, unknown> = {
      '~standard': {
        version: 1,
        vendor: 'sync-issues',
        validate: () => ({ issues: issuesList }),
      },
    };
    const result = runStandardSchemaSyncOrAsync(
      schema,
      'x',
      () => 'unexpected',
      (issues) => issues
    );
    expect(result).toBe(issuesList);
  });
});
