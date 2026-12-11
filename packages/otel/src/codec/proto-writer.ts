import { OtelError } from '../errors';

const DEFAULT_INITIAL_SLAB_BYTES = 16_384;
const DEFAULT_MAX_SLAB_BYTES = 4_194_304;
const DEFAULT_MAX_DEPTH = 32;
const TEXT_ENCODER = new TextEncoder();

export const WIRE_VARINT = 0;
export const WIRE_FIXED64 = 1;
export const WIRE_LEN = 2;

export interface ProtoWriterOptions {
  readonly initialBytes?: number;
  readonly maxBytes?: number;
  readonly maxDepth?: number;
}

const HEX_NIB_LUT = new Int8Array(128);
HEX_NIB_LUT.fill(-1);
for (let c = 48; c <= 57; c++) HEX_NIB_LUT[c] = c - 48;
for (let c = 65; c <= 70; c++) HEX_NIB_LUT[c] = c - 55;
for (let c = 97; c <= 102; c++) HEX_NIB_LUT[c] = c - 87;

const VARINT_LEN_BY_LZ = new Uint8Array(32);
for (let lz = 0; lz < 32; lz++) {
  VARINT_LEN_BY_LZ[lz] = (((31 - lz) / 7) | 0) + 1;
}

function varintByteLength(n: number): number {
  return VARINT_LEN_BY_LZ[Math.clz32(n | 1)] ?? 5;
}

export class ProtoWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;
  private readonly maxBytes: number;
  private readonly maxDepth: number;
  private readonly depthStack: Int32Array;
  private depth = 0;

  constructor(options: ProtoWriterOptions = {}) {
    const initial = options.initialBytes ?? DEFAULT_INITIAL_SLAB_BYTES;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_SLAB_BYTES;
    this.maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
    this.buf = new Uint8Array(Math.min(initial, this.maxBytes));
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
    this.depthStack = new Int32Array(this.maxDepth);
  }

  reset(): void {
    this.pos = 0;
    this.depth = 0;
  }

  get length(): number {
    return this.pos;
  }

  toBorrowedUint8Array(): Uint8Array {
    return this.buf.subarray(0, this.pos);
  }

  ensureCapacity(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.length) return;
    if (needed > this.maxBytes) {
      // ax-allow: web-spec
      throw new RangeError(
        `ProtoWriter slab limit exceeded: needed ${String(needed)} bytes, max ${String(this.maxBytes)}`,
      );
    }
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    if (nextCap > this.maxBytes) {
      nextCap = this.maxBytes;
    }
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos), 0);
    this.buf = next;
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  writeTag(fieldNumber: number, wireType: number): void {
    this.writeVarint32((fieldNumber << 3) | (wireType & 0x07));
  }

  writeVarint32(value: number): void {
    let v = value >>> 0;
    this.ensureCapacity(5);
    while (v >= 0x80) {
      this.buf[this.pos++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[this.pos++] = v;
  }

  writeRawVarint32(value: number): void {
    let v = value >>> 0;
    while (v >= 0x80) {
      this.buf[this.pos++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[this.pos++] = v;
  }

  writeVarint64(value: bigint): void {
    let v = BigInt.asUintN(64, value);
    this.ensureCapacity(10);
    let count = 0;
    while (v >= 0x80n && count < 10) {
      this.buf[this.pos++] = Number(v & 0x7fn) | 0x80;
      v >>= 7n;
      count++;
    }
    this.buf[this.pos++] = Number(v & 0x7fn);
  }

  writeRawVarint64(value: bigint): void {
    let v = BigInt.asUintN(64, value);
    let count = 0;
    while (v >= 0x80n && count < 10) {
      this.buf[this.pos++] = Number(v & 0x7fn) | 0x80;
      v >>= 7n;
      count++;
    }
    this.buf[this.pos++] = Number(v & 0x7fn);
  }

  writeBool(fieldNumber: number, value: boolean): void {
    this.writeTag(fieldNumber, WIRE_VARINT);
    this.ensureCapacity(1);
    this.buf[this.pos++] = value ? 1 : 0;
  }

  writeUint32(fieldNumber: number, value: number): void {
    this.writeTag(fieldNumber, WIRE_VARINT);
    this.writeVarint32(value);
  }

  writeInt64(fieldNumber: number, value: bigint): void {
    this.writeTag(fieldNumber, WIRE_VARINT);
    this.writeVarint64(value);
  }

  writeInt53(fieldNumber: number, value: number): void {
    this.writeTag(fieldNumber, WIRE_VARINT);
    if (value >= 0 && value < 0x8000_0000) {
      this.writeVarint32(value);
      return;
    }
    let lo = value >>> 0;
    let hi = Math.floor(value / 0x1_0000_0000) >>> 0;
    this.ensureCapacity(10);
    while (hi !== 0 || lo >= 0x80) {
      this.buf[this.pos++] = (lo & 0x7f) | 0x80;
      lo = ((lo >>> 7) | (hi << 25)) >>> 0;
      hi = hi >>> 7;
    }
    this.buf[this.pos++] = lo;
  }

  writeFixed64(fieldNumber: number, value: bigint): void {
    this.writeTag(fieldNumber, WIRE_FIXED64);
    this.writeRawFixed64(value);
  }

  writeFixed64SafeInt(fieldNumber: number, value: number): void {
    this.writeTag(fieldNumber, WIRE_FIXED64);
    this.writeRawFixed64SafeInt(value);
  }

  writeRawFixed64(value: bigint): void {
    this.ensureCapacity(8);
    this.view.setBigUint64(this.pos, BigInt.asUintN(64, value), true);
    this.pos += 8;
  }

  writeRawFixed64SafeInt(value: number): void {
    const lo = value >>> 0;
    const hi = Math.floor(value / 0x1_0000_0000) >>> 0;
    this.ensureCapacity(8);
    this.view.setUint32(this.pos, lo, true);
    this.view.setUint32(this.pos + 4, hi, true);
    this.pos += 8;
  }

  writeRawFixed64SafeIntArray(values: readonly number[]): void {
    const len = values.length;
    if (len === 0) return;
    this.ensureCapacity(len * 8);
    let p = this.pos;
    for (let i = 0; i < len; i++) {
      const value = values[i] ?? 0;
      const lo = value >>> 0;
      const hi = Math.floor(value / 0x1_0000_0000) >>> 0;
      this.view.setUint32(p, lo, true);
      this.view.setUint32(p + 4, hi, true);
      p += 8;
    }
    this.pos = p;
  }

  writeSfixed64(fieldNumber: number, value: bigint): void {
    this.writeTag(fieldNumber, WIRE_FIXED64);
    this.ensureCapacity(8);
    this.view.setBigInt64(this.pos, BigInt.asIntN(64, value), true);
    this.pos += 8;
  }

  writeDouble(fieldNumber: number, value: number): void {
    this.writeTag(fieldNumber, WIRE_FIXED64);
    this.writeRawDouble(value);
  }

  writeRawDouble(value: number): void {
    this.ensureCapacity(8);
    this.view.setFloat64(this.pos, value, true);
    this.pos += 8;
  }

  writeRawDoubleArray(values: readonly number[]): void {
    const len = values.length;
    if (len === 0) return;
    this.ensureCapacity(len * 8);
    let p = this.pos;
    for (let i = 0; i < len; i++) {
      this.view.setFloat64(p, values[i] ?? 0, true);
      p += 8;
    }
    this.pos = p;
  }

  writeBytes(fieldNumber: number, bytes: Uint8Array): void {
    this.writeTag(fieldNumber, WIRE_LEN);
    this.writeVarint32(bytes.length);
    this.ensureCapacity(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  writeHexBytes(fieldNumber: number, hex: string, expectedBytes: number): void {
    this.writeTag(fieldNumber, WIRE_LEN);
    this.writeVarint32(expectedBytes);
    this.ensureCapacity(expectedBytes);
    let p = this.pos;
    for (let i = 0; i < expectedBytes; i++) {
      const c0 = hex.charCodeAt(i * 2);
      const c1 = hex.charCodeAt(i * 2 + 1);
      const hi = c0 < 128 ? (HEX_NIB_LUT[c0] ?? -1) : -1;
      const lo = c1 < 128 ? (HEX_NIB_LUT[c1] ?? -1) : -1;
      this.buf[p++] = ((hi < 0 ? 0 : hi) << 4) | (lo < 0 ? 0 : lo);
    }
    this.pos = p;
  }

  writeString(fieldNumber: number, value: string): void {
    const len = value.length;
    if (len === 0) {
      this.writeTag(fieldNumber, WIRE_LEN);
      this.writeVarint32(0);
      return;
    }
    this.writeTag(fieldNumber, WIRE_LEN);
    if (len <= 42) {
      this.ensureCapacity(1 + len * 3);
      const lenPos = this.pos;
      const start = lenPos + 1;
      let isAscii = true;
      for (let i = 0; i < len; i++) {
        const code = value.charCodeAt(i);
        if (code >= 0x80) {
          isAscii = false;
          break;
        }
        this.buf[start + i] = code;
      }
      if (isAscii) {
        this.buf[lenPos] = len;
        this.pos = start + len;
        return;
      }
      const result = TEXT_ENCODER.encodeInto(value, this.buf.subarray(start));
      this.buf[lenPos] = result.written;
      this.pos = start + result.written;
      return;
    }

    const maxUtf8 = len * 3;
    const lenBytes = varintByteLength(maxUtf8);
    this.ensureCapacity(lenBytes + maxUtf8);
    const lenPos = this.pos;
    this.pos += 1;
    const result = TEXT_ENCODER.encodeInto(value, this.buf.subarray(this.pos));
    const written = result.written;
    const actualLenBytes = varintByteLength(written);
    if (actualLenBytes > 1) {
      this.ensureCapacity(actualLenBytes - 1);
      this.buf.copyWithin(lenPos + actualLenBytes, lenPos + 1, lenPos + 1 + written);
    }
    this.writeVarintAt(lenPos, written);
    this.pos = lenPos + actualLenBytes + written;
  }

  beginMessage(fieldNumber: number): void {
    if (this.depth >= this.maxDepth) {
      // ax-allow: web-spec
      throw new RangeError(`ProtoWriter max message depth ${String(this.maxDepth)} exceeded`);
    }
    this.writeTag(fieldNumber, WIRE_LEN);
    this.ensureCapacity(1);
    this.depthStack[this.depth++] = this.pos;
    this.pos += 1;
  }

  endMessage(): void {
    if (this.depth <= 0) {
      throw new OtelError(
        'OTEL_PROTO_WRITER_UNMATCHED_END',
        'ProtoWriter endMessage() called without matching beginMessage()',
      );
    }
    const lenPos = this.depthStack[--this.depth] ?? 0;
    const bodyStart = lenPos + 1;
    const bodyLen = this.pos - bodyStart;
    const actualLenBytes = varintByteLength(bodyLen);
    if (actualLenBytes > 1) {
      this.ensureCapacity(actualLenBytes - 1);
      this.buf.copyWithin(lenPos + actualLenBytes, bodyStart, this.pos);
      this.pos += actualLenBytes - 1;
    }
    this.writeVarintAt(lenPos, bodyLen);
  }

  private writeVarintAt(offset: number, value: number): void {
    let v = value >>> 0;
    let cursor = offset;
    while (v >= 0x80) {
      this.buf[cursor++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[cursor] = v;
  }
}

export class ProtoSlabPool {
  private readonly pool: ProtoWriter[] = [];
  private readonly maxPooled: number;
  private readonly writerOptions: ProtoWriterOptions;

  constructor(maxPooled = 4, writerOptions: ProtoWriterOptions = {}) {
    this.maxPooled = maxPooled;
    this.writerOptions = writerOptions;
  }

  acquire(): ProtoWriter {
    const writer = this.pool.pop();
    if (writer !== undefined) {
      writer.reset();
      return writer;
    }
    return new ProtoWriter(this.writerOptions);
  }

  release(writer: ProtoWriter): void {
    writer.reset();
    if ((writer as unknown as { buf?: Uint8Array }).buf && (writer as unknown as { buf: Uint8Array }).buf.byteLength > 262_144) {
      return;
    }
    if (this.pool.length < this.maxPooled) {
      this.pool.push(writer);
    }
  }
}
