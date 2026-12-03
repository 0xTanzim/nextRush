/**
 * @nextrush/runtime - the ordered header map of a recorded response
 *
 * One implementation of the header semantics every adapter exposes through
 * `ctx.set()`: case-insensitive lookup, write-order preservation, multi-value
 * fields, accumulated `Set-Cookie`, and array values that replace a field before
 * contributing each element.
 *
 * The list is allocated on the first write, so a response whose only header is
 * the body method's content type never allocates one. Case-insensitive compares
 * never lower-case the field: a header name is an ASCII token, so a length check
 * plus a per-character fold is both allocation-free and cheap.
 *
 * @packageDocumentation
 */

/**
 * One header value as it will be flushed: the writing caller's field casing and
 * a single value. A multi-value field is repeated, one entry per value, so
 * `set-cookie` never has to be joined and re-split.
 */
export type OutgoingHeaderEntry = readonly [name: string, value: string];

/** Writable entry storage; {@link HeaderList.entries} narrows it to readonly. */
type MutableHeaderEntry = [name: string, value: string];

const SET_COOKIE = 'set-cookie';
const CONTENT_LENGTH = 'content-length';
const CONTENT_TYPE = 'content-type';
const LOWERCASE_C = 0x63;
const LOWERCASE_S = 0x73;

/** Packed Smi bitmask flags on HeaderList for O(1) flush and removal checks. */
const HL_CONTENT_LENGTH = 1 << 0;
const HL_CONTENT_TYPE = 1 << 1;
const HL_MULTI = 1 << 2;
const HL_SET_COOKIE = 1 << 3;

export function specialHeaderMask(field: string): number {
  const f0 = field.charCodeAt(0) | 0x20;
  if (f0 === LOWERCASE_C) {
    if (field.length === 14 && sameHeaderName(field, CONTENT_LENGTH)) return HL_CONTENT_LENGTH;
    if (field.length === 12 && sameHeaderName(field, CONTENT_TYPE)) return HL_CONTENT_TYPE;
  } else if (f0 === LOWERCASE_S && field.length === 10 && sameHeaderName(field, SET_COOKIE)) {
    return HL_SET_COOKIE;
  }
  return 0;
}

/**
 * Whether two header names are equal ignoring ASCII case, without allocating.
 *
 * @remarks
 * Header names are validated against RFC 9110's `token` grammar before they
 * reach here, so every character is ASCII; folding bit 0x20 is therefore exact.
 */
export function sameHeaderName(left: string, right: string): boolean {
  if (left === right) return true;
  const len = left.length;
  if (len !== right.length) return false;
  if (len > 0 && (left.charCodeAt(len - 1) | 0x20) !== (right.charCodeAt(len - 1) | 0x20)) {
    return false;
  }
  for (let index = 0; index < len - 1; index += 1) {
    if ((left.charCodeAt(index) | 0x20) !== (right.charCodeAt(index) | 0x20)) return false;
  }
  return true;
}

/**
 * An ordered, case-insensitive header map with multi-value support.
 *
 * @remarks
 * Order is write order, except that a scalar write to an existing field keeps
 * that field's position and replaces its value in place. Stored as parallel
 * arrays (Structure-of-Arrays) so normal header writes allocate zero tuples.
 */
export class HeaderList {
  private _names: string[] = [];
  private _values: string[] = [];
  private _flags = 0;

  /** Number of recorded header entries (`@internal`). */
  get count(): number {
    return this._names.length;
  }

  /** Whether any multi-value or accumulating header (`set-cookie`, array) exists (`@internal`). */
  get hasMultiValues(): boolean {
    return (this._flags & HL_MULTI) !== 0;
  }

  /** Whether an explicit `Content-Type` header is stored in this list (`@internal`). */
  get hasExplicitContentType(): boolean {
    return (this._flags & HL_CONTENT_TYPE) !== 0;
  }

  /** Parallel header names in write order (`@internal` read-only view). */
  rawNames(): readonly string[] {
    return this._names;
  }

  /** Parallel header values in write order (`@internal` read-only view). */
  rawValues(): readonly string[] {
    return this._values;
  }

  /**
   * Apply the `ctx.set()` semantics to one field.
   *
   * @param field - The caller's field name; its casing is what flushes.
   * @param value - A scalar replaces the field; `set-cookie` accumulates; an
   *   array replaces the field and then contributes each element in order.
   */
  set(field: string, value: string | string[]): void {
    const special = specialHeaderMask(field);
    if (Array.isArray(value)) {
      this.remove(field);
      if (value.length > 0) {
        this._flags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
        if (value.length > 1 || (special & HL_SET_COOKIE) !== 0) {
          this._flags |= HL_MULTI;
        }
        for (const item of value) {
          this._append(field, item);
        }
      }
      return;
    }

    this._flags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
    if (field.length === 9 && field === '__proto__') this._flags |= HL_MULTI;

    if ((special & HL_SET_COOKIE) !== 0) {
      this._flags |= HL_MULTI;
      this._append(field, value);
      return;
    }

    const names = this._names;
    const values = this._values;
    const idx = this.firstIndex(field);
    if (idx !== -1) {
      names[idx] = field;
      values[idx] = value;
      return;
    }
    names.push(field);
    values.push(value);
  }

  /** Fast-path removal for `content-length` on body rewrite: 1-cycle skip when absent (`@internal`). */
  removeContentLength(): void {
    if ((this._flags & HL_CONTENT_LENGTH) === 0) return;
    this.remove(CONTENT_LENGTH);
  }

  /** Remove every value of a field, case-insensitively. */
  remove(field: string): void {
    const names = this._names;
    const len = names.length;
    if (len === 0) return;

    const values = this._values;
    let writeIdx = 0;
    let newFlags = 0;
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name === undefined || val === undefined || sameHeaderName(name, field)) {
        continue;
      }
      names[writeIdx] = name;
      values[writeIdx] = val;
      writeIdx += 1;
      const special = specialHeaderMask(name);
      newFlags |= special & (HL_CONTENT_LENGTH | HL_CONTENT_TYPE);
      if (
        (special & HL_SET_COOKIE) !== 0 ||
        ((this._flags & HL_MULTI) !== 0 && this.firstIndex(name) < writeIdx - 1)
      ) {
        newFlags |= HL_MULTI;
      }
    }
    names.length = writeIdx;
    values.length = writeIdx;
    this._flags = newFlags;
  }

  /** The first value recorded for a field, case-insensitively. */
  get(field: string): string | undefined {
    const idx = this.firstIndex(field);
    return idx === -1 ? undefined : this._values[idx];
  }

  /** Whether a field has at least one value. */
  has(field: string): boolean {
    return this.firstIndex(field) !== -1;
  }

  /** Every value recorded for a field, in write order. */
  getAll(field: string): string[] {
    const names = this._names;
    const len = names.length;
    if (len === 0) return [];
    const values = this._values;
    const out: string[] = [];
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name !== undefined && val !== undefined && sameHeaderName(name, field)) out.push(val);
    }
    return out;
  }

  /** The entries in write order, or `undefined` while nothing has been written. */
  entries(): readonly OutgoingHeaderEntry[] | undefined {
    const names = this._names;
    const len = names.length;
    if (len === 0) return undefined;
    const values = this._values;
    const out: MutableHeaderEntry[] = [];
    for (let i = 0; i < len; i++) {
      const name = names[i];
      const val = values[i];
      if (name !== undefined && val !== undefined) out.push([name, val]);
    }
    return out.length === 0 ? undefined : out;
  }

  private firstIndex(field: string): number {
    const names = this._names;
    const flen = field.length;
    const fLast = flen > 0 ? field.charCodeAt(flen - 1) | 0x20 : 0;
    for (let i = 0; i < names.length; i++) {
      const existing = names[i];
      if (
        existing !== undefined &&
        (existing === field ||
          (existing.length === flen &&
            (existing.charCodeAt(flen - 1) | 0x20) === fLast &&
            sameHeaderName(existing, field)))
      ) {
        return i;
      }
    }
    return -1;
  }

  private _append(field: string, value: string): void {
    const idx = this.firstIndex(field);
    this._names.push(idx !== -1 ? this._names[idx]! : field);
    this._values.push(value);
  }
}

/** Constant-time length + first-char check before full ASCII case-insensitive fold. */
export function isHeaderField(field: string, expected: string, firstLower: number): boolean {
  return (
    field.length === expected.length &&
    (field.charCodeAt(0) | 0x20) === firstLower &&
    sameHeaderName(field, expected)
  );
}
