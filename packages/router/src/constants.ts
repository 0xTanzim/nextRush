export const NULL_PROTO: object = Object.freeze(Object.create(null) as object);

function NullProtoParams(this: Record<string, string>): void {
  return;
}
NullProtoParams.prototype = NULL_PROTO;

type EmptyParamCtor = new () => Record<string, string>;
type Param1Ctor = new (k0: string, v0: string) => Record<string, string>;
type Param2Ctor = new (k0: string, v0: string, k1: string, v1: string) => Record<string, string>;

export function createEmptyParamRecord(): Record<string, string> {
  return new (NullProtoParams as unknown as EmptyParamCtor)();
}

export const EMPTY_PARAMS: Record<string, string> = Object.freeze(createEmptyParamRecord());

function ParamBox1(this: Record<string, string>, k0: string, v0: string): void {
  this[k0] = v0;
}
ParamBox1.prototype = NULL_PROTO;

export function createParam1(k0: string, v0: string): Record<string, string> {
  return new (ParamBox1 as unknown as Param1Ctor)(k0, v0);
}

function ParamBox2(
  this: Record<string, string>,
  k0: string,
  v0: string,
  k1: string,
  v1: string
): void {
  this[k0] = v0;
  this[k1] = v1;
}
ParamBox2.prototype = NULL_PROTO;

export function createParam2(
  k0: string,
  v0: string,
  k1: string,
  v1: string
): Record<string, string> {
  return new (ParamBox2 as unknown as Param2Ctor)(k0, v0, k1, v1);
}
