const UTF8_ENCODER = new TextEncoder();

const HEX = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0'));

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL_STATE = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const WORK_STATE = new Uint32Array(8);
const WORK_SCHEDULE = new Uint32Array(64);

function compressBlock(padded: Uint8Array, offset: number): void {
  for (let i = 0; i < 16; i++) {
    const p = offset + (i << 2);
    WORK_SCHEDULE[i] =
      ((padded[p]! << 24) | (padded[p + 1]! << 16) | (padded[p + 2]! << 8) | padded[p + 3]!) >>> 0;
  }
  for (let i = 16; i < 64; i++) {
    const w15 = WORK_SCHEDULE[i - 15]!;
    const w2 = WORK_SCHEDULE[i - 2]!;
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    WORK_SCHEDULE[i] = (WORK_SCHEDULE[i - 16]! + s0 + WORK_SCHEDULE[i - 7]! + s1) >>> 0;
  }

  let a = WORK_STATE[0]!;
  let b = WORK_STATE[1]!;
  let c = WORK_STATE[2]!;
  let d = WORK_STATE[3]!;
  let e = WORK_STATE[4]!;
  let f = WORK_STATE[5]!;
  let g = WORK_STATE[6]!;
  let h = WORK_STATE[7]!;

  for (let i = 0; i < 64; i++) {
    const sigma1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const choose = (e & f) ^ (~e & g);
    const temp1 = (h + sigma1 + choose + K[i]! + WORK_SCHEDULE[i]!) >>> 0;
    const sigma0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const majority = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (sigma0 + majority) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  WORK_STATE[0] = (WORK_STATE[0]! + a) >>> 0;
  WORK_STATE[1] = (WORK_STATE[1]! + b) >>> 0;
  WORK_STATE[2] = (WORK_STATE[2]! + c) >>> 0;
  WORK_STATE[3] = (WORK_STATE[3]! + d) >>> 0;
  WORK_STATE[4] = (WORK_STATE[4]! + e) >>> 0;
  WORK_STATE[5] = (WORK_STATE[5]! + f) >>> 0;
  WORK_STATE[6] = (WORK_STATE[6]! + g) >>> 0;
  WORK_STATE[7] = (WORK_STATE[7]! + h) >>> 0;
}

// Synchronous, non-reentrant digest into WORK_STATE so callers avoid per-hash DataView/typed-array churn.
function digestIntoWorkState(data: Uint8Array): void {
  const byteLength = data.length;
  const paddedLength = Math.ceil((byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[byteLength] = 0x80;

  const hi = Math.floor(byteLength / 0x20000000) >>> 0;
  const lo = (byteLength << 3) >>> 0;
  padded[paddedLength - 8] = (hi >>> 24) & 0xff;
  padded[paddedLength - 7] = (hi >>> 16) & 0xff;
  padded[paddedLength - 6] = (hi >>> 8) & 0xff;
  padded[paddedLength - 5] = hi & 0xff;
  padded[paddedLength - 4] = (lo >>> 24) & 0xff;
  padded[paddedLength - 3] = (lo >>> 16) & 0xff;
  padded[paddedLength - 2] = (lo >>> 8) & 0xff;
  padded[paddedLength - 1] = lo & 0xff;

  WORK_STATE.set(INITIAL_STATE);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    compressBlock(padded, offset);
  }
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  digestIntoWorkState(data);
  const digest = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const word = WORK_STATE[i]!;
    const p = i << 2;
    digest[p] = (word >>> 24) & 0xff;
    digest[p + 1] = (word >>> 16) & 0xff;
    digest[p + 2] = (word >>> 8) & 0xff;
    digest[p + 3] = word & 0xff;
  }
  return digest;
}

export function sha256Hex(input: string): string {
  digestIntoWorkState(UTF8_ENCODER.encode(input));
  let hex = '';
  for (let i = 0; i < 8; i++) {
    const word = WORK_STATE[i]!;
    hex +=
      HEX[(word >>> 24) & 0xff]! +
      HEX[(word >>> 16) & 0xff]! +
      HEX[(word >>> 8) & 0xff]! +
      HEX[word & 0xff]!;
  }
  return hex;
}
