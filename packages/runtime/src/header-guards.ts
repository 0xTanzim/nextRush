import { HeaderValidationError } from '@nextrush/errors';

const H_TOKEN = 1;
const H_VALUE = 2;

const HEADER_CHAR_LUT = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  if (c === 9 || (c >= 0x20 && (c < 0x7f || c > 0x9f))) HEADER_CHAR_LUT[c] = H_VALUE;
  if ((c > 47 && c < 58) || (c > 64 && c < 91) || (c > 96 && c < 123)) {
    HEADER_CHAR_LUT[c] = H_TOKEN | H_VALUE;
  }
}
for (const ch of "!#$%&'*+-.^_`|~") {
  HEADER_CHAR_LUT[ch.charCodeAt(0)] = H_TOKEN | H_VALUE;
}

function throwInvalidHeader(kind: 'field' | 'value'): never {
  throw new HeaderValidationError(`Header ${kind} contains invalid characters`);
}

function assertValueGrammar(value: string): void {
  const len = value.length;
  if (len === 0) return;

  const first = value.charCodeAt(0);
  const last = value.charCodeAt(len - 1);
  if (first === 0x20 || first === 0x09 || last === 0x20 || last === 0x09) {
    throwInvalidHeader('value');
  }
  let ok = H_VALUE;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    ok &= c > 0xff ? 0 : HEADER_CHAR_LUT[c]!;
  }
  if (ok === 0) {
    throwInvalidHeader('value');
  }
}

function assertValueArray(items: string[]): void {
  for (const item of items) {
    assertValueGrammar(item);
  }
}

const MAX_VALIDATED_FIELD_CACHE = 256;
const VALIDATED_FIELD_NAMES = new Set<string>();

function assertFieldName(field: string): void {
  if (VALIDATED_FIELD_NAMES.has(field)) return;
  const fieldLen = field.length;
  if (fieldLen === 0) throwInvalidHeader('field');
  for (let i = 0; i < fieldLen; i++) {
    const c = field.charCodeAt(i);
    if (c > 0x7f || ((HEADER_CHAR_LUT[c] ?? 0) & H_TOKEN) === 0) {
      throwInvalidHeader('field');
    }
  }
  if (VALIDATED_FIELD_NAMES.size < MAX_VALIDATED_FIELD_CACHE) {
    VALIDATED_FIELD_NAMES.add(field);
  }
}

export function assertHeaderSafe(field: string, value: string | number | string[]): void {
  assertFieldName(field);
  if (typeof value === 'string') {
    assertValueGrammar(value);
  } else if (typeof value !== 'number') {
    assertValueArray(value);
  }
}

export function isBodylessResponse(method: string, status: number): boolean {
  return method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
}
