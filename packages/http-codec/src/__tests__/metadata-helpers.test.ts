import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_PROTO_DEPTH,
  isPlainMetadataContainer,
  readDataProperty,
  readDescriptorChain,
} from '../metadata.js';

describe('readDescriptorChain', () => {
  it('returns found with isOwn flag, absent, depth-exceeded, and error results', () => {
    const own = { key: 1 };
    expect(readDescriptorChain(own, 'key')).toMatchObject({
      status: 'found',
      isOwn: true,
      descriptor: { value: 1 },
    });

    const proto = { inherited: 'yes' };
    const child = Object.create(proto) as object;
    expect(readDescriptorChain(child, 'inherited')).toMatchObject({
      status: 'found',
      isOwn: false,
      descriptor: { value: 'yes' },
    });

    expect(readDescriptorChain({}, 'missing')).toEqual({ status: 'absent' });

    let deep: object = { key: 'far' };
    for (let i = 0; i < DEFAULT_MAX_PROTO_DEPTH; i++) {
      deep = Object.create(deep) as object;
    }
    expect(readDescriptorChain(deep, 'key')).toEqual({ status: 'depth-exceeded' });

    const descError = new Error('descriptor trap');
    const throwingDesc = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw descError;
        },
      }
    );
    expect(readDescriptorChain(throwingDesc, 'key')).toEqual({
      status: 'error',
      error: descError,
    });

    const protoError = new Error('prototype trap');
    const throwingProto = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw protoError;
        },
      }
    );
    expect(readDescriptorChain(throwingProto, 'key')).toEqual({
      status: 'error',
      error: protoError,
    });
  });
});

describe('readDataProperty', () => {
  it('returns data values and yields undefined for accessors and missing keys', () => {
    const withGetter = Object.defineProperty({}, 'prop', {
      get() {
        throw new Error('getter must not execute');
      },
    });
    expect(readDataProperty(withGetter, 'prop')).toBeUndefined();
    expect(readDataProperty({}, 'missing')).toBeUndefined();
    expect(readDataProperty({ prop: 42 }, 'prop')).toBe(42);
  });
});

describe('isPlainMetadataContainer', () => {
  it('accepts plain objects and rejects primitives, built-ins, and throwing Symbol.hasInstance checks', () => {
    expect(isPlainMetadataContainer({})).toBe(true);
    expect(isPlainMetadataContainer(Object.create(null))).toBe(true);
    expect(isPlainMetadataContainer(null)).toBe(false);
    expect(isPlainMetadataContainer('str')).toBe(false);
    expect(isPlainMetadataContainer([])).toBe(false);
    expect(isPlainMetadataContainer(new Date())).toBe(false);
    expect(isPlainMetadataContainer(/re/)).toBe(false);
    expect(isPlainMetadataContainer(new Map())).toBe(false);
    expect(isPlainMetadataContainer(new Set())).toBe(false);
    expect(isPlainMetadataContainer(new ArrayBuffer(4))).toBe(false);
    expect(isPlainMetadataContainer(new Uint8Array(4))).toBe(false);

    const hostileProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('instanceof trap');
        },
      }
    );
    expect(isPlainMetadataContainer(hostileProxy)).toBe(false);
  });
});
