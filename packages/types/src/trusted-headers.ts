export const SET_TRUSTED_HEADERS = Symbol.for('nr.th');

export function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}
