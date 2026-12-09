// Null-prototype base keeps Object.prototype unreachable while preserving V8 fast properties.
export const NULL_PROTO: object = Object.freeze(Object.create(null) as object);

function NullProtoBagFn(): void {
  return;
}
NullProtoBagFn.prototype = NULL_PROTO;

export function createNullProtoBag(): Record<string, string | string[]> {
  return new (NullProtoBagFn as unknown as new () => Record<string, string | string[]>)();
}
