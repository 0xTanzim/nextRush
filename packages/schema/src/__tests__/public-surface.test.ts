import { describe, expect, it } from 'vitest';
import * as api from '../index.js';

describe('@nextrush/schema public surface', () => {
  it('locks the root export list', () => {
    expect(Object.keys(api).sort()).toEqual([
      'formatStandardIssuePath',
      'formatStandardIssues',
      'freezeStandardSchemaWrapper',
      'isStandardSchema',
      'readStandardSchema',
      'runStandardSchemaSnapshot',
      'runStandardSchemaSyncOrAsync',
    ]);
  });
});
