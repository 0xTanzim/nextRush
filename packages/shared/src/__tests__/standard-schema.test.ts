import { describe, expect, it } from 'vitest';
import { isStandardSchema } from '../schema.js';

describe('Standard Schema detection', () => {
  it('accepts callable schemas with own data properties', () => {
    const schema = Object.assign(() => undefined, {
      '~standard': { validate: () => ({ value: 'ok' }) },
    });

    expect(isStandardSchema(schema)).toBe(true);
  });

  it('accepts Zod v4-style lazy ~standard prototype getters without throwing', () => {
    class LazySchema {
      get '~standard'() {
        return { validate: () => ({ value: 'ok' }) };
      }
    }
    expect(isStandardSchema(new LazySchema())).toBe(true);
  });

  it('returns false safely when a ~standard getter throws', () => {
    const schema = Object.defineProperty({}, '~standard', {
      get() {
        throw new Error('hostile getter');
      },
    });

    expect(isStandardSchema(schema)).toBe(false);
  });

  it('does not invoke a hostile validate getter', () => {
    let calls = 0;
    const standard = Object.defineProperty({}, 'validate', {
      get() {
        calls += 1;
        throw new Error('getter must not run');
      },
    });

    expect(isStandardSchema({ '~standard': standard })).toBe(false);
    expect(calls).toBe(0);
  });
});
