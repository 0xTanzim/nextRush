// Null-prototype base keeps Object.prototype unreachable while preserving V8 fast properties.
export const NULL_PROTO: object = Object.freeze(Object.create(null) as object);

function NullProtoBagFn(): void {
  return;
}
NullProtoBagFn.prototype = NULL_PROTO;

export function createNullProtoBag(): Record<string, string | string[]> {
  return new (NullProtoBagFn as unknown as new () => Record<string, string | string[]>)();
}

function ParamBox1(this: Record<string, string | string[]>, k0: string, v0: string): void {
  if (k0 === '__proto__' || k0 === 'constructor' || k0 === 'prototype') return;
  this[k0] = v0;
}
ParamBox1.prototype = NULL_PROTO;

export function createParam1(k0: string, v0: string): Record<string, string | string[]> {
  return new (
    ParamBox1 as unknown as new (k0: string, v0: string) => Record<string, string | string[]>
  )(k0, v0);
}

function ParamBox2(
  this: Record<string, string | string[]>,
  k0: string,
  v0: string,
  k1: string,
  v1: string
): void {
  if (k0 !== '__proto__' && k0 !== 'constructor' && k0 !== 'prototype') {
    this[k0] = v0;
  }
  if (k1 !== '__proto__' && k1 !== 'constructor' && k1 !== 'prototype') {
    this[k1] = v1;
  }
}
ParamBox2.prototype = NULL_PROTO;

export function createParam2(
  k0: string,
  v0: string,
  k1: string,
  v1: string
): Record<string, string | string[]> {
  return new (
    ParamBox2 as unknown as new (
      k0: string,
      v0: string,
      k1: string,
      v1: string
    ) => Record<string, string | string[]>
  )(k0, v0, k1, v1);
}
