import { describe, expect, it } from 'vitest';
import { runSchemaSyncOrAsync } from '../run-schema.js';

describe('schema validation results with hostile then getters', () => {
  it('surfaces a throwing then getter instead of treating the result as a synchronous success', () => {
    const hostile = {
      get then(): unknown {
        throw new Error('then getter boom');
      },
      value: { ok: 1 },
    };
    const schema = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: () => hostile,
      },
    };

    expect(() => runSchemaSyncOrAsync(schema as never, { ok: 1 }, 'body')).toThrow('then getter boom');
  });
});
