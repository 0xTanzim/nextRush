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
    const flen = field.length;
    const f0 = field.charCodeAt(0) | 0x20;
    // WHY: Pre-gate content-length / content-type / set-cookie behind 1-cycle first-char compare so
    // non-c/s headers (`X-*`, `Vary`, `Location`, etc.) skip 3 length+folding comparisons.
    let isCl = false;
    let isCt = false;
    let isSc = false;
    if (f0 === LOWERCASE_C) {
      if (flen === 14) isCl = sameHeaderName(field, CONTENT_LENGTH);
      else if (flen === 12) isCt = sameHeaderName(field, CONTENT_TYPE);
    } else if (f0 === LOWERCASE_S && flen === 10) {
      isSc = sameHeaderName(field, SET_COOKIE);
    }

    if (Array.isArray(value)) {
      this.remove(field);
      if (value.length > 0) {
        if (isCl) this._flags |= HL_CONTENT_LENGTH;
        if (isCt) this._flags |= HL_CONTENT_TYPE;
        if (value.length > 1 || isSc) {
          this._flags |= HL_MULTI;
        }
        for (const item of value) {
          this._append(field, item);
        }
      }
      return;
    }

    if (isCl) this._flags |= HL_CONTENT_LENGTH;
    else if (isCt) this._flags |= HL_CONTENT_TYPE;
    else if (flen === 9 && field === '__proto__') this._flags |= HL_MULTI;

    if (isSc) {
      this._flags |= HL_MULTI;
      this._append(field, value);
      return;
    }

    const names = this._names;
    const values = this._values;
    const len = names.length;
    if (len > 0) {
      const fLast = field.charCodeAt(flen - 1) | 0x20;
      for (let index = 0; index < len; index += 1) {
        const existing = names[index];
        if (
          existing !== undefined &&
          (existing === field ||
            (existing.length === flen &&
              (existing.charCodeAt(flen - 1) | 0x20) === fLast &&
              sameHeaderName(existing, field)))
        ) {
          names[index] = field;
          values[index] = value;
          return;
        }
      }
    }
    names.push(field);
    values.push(value);
  }

  /**
   * Fast-path removal for `content-length` on body rewrite: 1-cycle skip when absent (`@internal`).
   */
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
      if (name === undefined || val === undefined || name === field || sameHeaderName(name, field)) {
        continue;
      }
      names[writeIdx] = name;
      values[writeIdx] = val;
      writeIdx += 1;
      if (isHeaderField(name, CONTENT_LENGTH, LOWERCASE_C)) newFlags |= HL_CONTENT_LENGTH;
      else if (isHeaderField(name, CONTENT_TYPE, LOWERCASE_C)) newFlags |= HL_CONTENT_TYPE;
      else if (isHeaderField(name, SET_COOKIE, LOWERCASE_S)) newFlags |= HL_MULTI;
      else if ((this._flags & HL_MULTI) !== 0 && hasEarlierName(names, writeIdx - 1, name)) {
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
      if (name !== undefined && val !== undefined && (name === field || sameHeaderName(name, field))) {
        out.push(val);
      }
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
      if (name !== undefined && val !== undefined) {
        out.push([name, val]);
      }
    }
    return out.length === 0 ? undefined : out;
  }

  private firstIndex(field: string): number {
    const names = this._names;
    const len = names.length;
    for (let i = 0; i < len; i++) {
      const name = names[i];
      if (name !== undefined && (name === field || sameHeaderName(name, field))) return i;
    }
    return -1;
  }

  private _append(field: string, value: string): void {
    const names = this._names;
    const values = this._values;
    const len = names.length;
    // Reuse the casing already recorded for this field so a multi-value field
    // flushes under one name, whatever casing each write used.
    for (let i = 0; i < len; i++) {
      const existing = names[i];
      if (existing !== undefined && (existing === field || sameHeaderName(existing, field))) {
        names.push(existing);
        values.push(value);
        return;
      }
    }
    names.push(field);
    values.push(value);
  }
}

function hasEarlierName(names: readonly string[], beforeCount: number, field: string): boolean {
  for (let i = 0; i < beforeCount; i++) {
    const existing = names[i];
    if (existing !== undefined && sameHeaderName(existing, field)) return true;
  }
  return false;
}

/** Constant-time length + first-char check before full ASCII case-insensitive fold. */
function isHeaderField(field: string, expected: string, firstLower: number): boolean {
  return (
    field.length === expected.length &&
    (field.charCodeAt(0) | 0x20) === firstLower &&
    sameHeaderName(field, expected)
  );
}
