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

function varintByteLength(n: number): number {
  if (n < 128) return 1;
  if (n < 16_384) return 2;
  if (n < 2_097_152) return 3;
  if (n < 268_435_456) return 4;
  return 5;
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

  private ensureCapacity(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buf.length) return;
    if (needed > this.maxBytes) {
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
    for (let i = 0; i < expectedBytes; i++) {
      const hi = hexNibble(hex.charCodeAt(i * 2));
      const lo = hexNibble(hex.charCodeAt(i * 2 + 1));
      this.buf[this.pos++] = (hi << 4) | lo;
    }
  }

  writeString(fieldNumber: number, value: string): void {
    if (value.length === 0) {
      this.writeTag(fieldNumber, WIRE_LEN);
      this.writeVarint32(0);
      return;
    }
    this.writeTag(fieldNumber, WIRE_LEN);
    const maxUtf8 = value.length * 3;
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
      throw new RangeError(`ProtoWriter max message depth ${String(this.maxDepth)} exceeded`);
    }
    this.writeTag(fieldNumber, WIRE_LEN);
    this.ensureCapacity(1);
    this.depthStack[this.depth++] = this.pos;
    this.pos += 1;
  }

  endMessage(): void {
    if (this.depth <= 0) {
      throw new Error('ProtoWriter endMessage() called without matching beginMessage()');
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

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 97 && code <= 102) return code - 87;
  if (code >= 65 && code <= 70) return code - 55;
  return 0;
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
    if (this.pool.length < this.maxPooled) {
      this.pool.push(writer);
    }
  }
}
