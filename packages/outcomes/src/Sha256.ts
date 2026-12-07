/**
 * An incremental SHA-256 (FIPS 180-4). Web Crypto digests only a whole
 * buffer, and an import reads its file as a stream, so the importer hashes
 * each chunk as it passes. A test compares it with Web Crypto.
 */
const constants = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotate = (value: number, bits: number): number => (value >>> bits) | (value << (32 - bits));

const at = (values: Uint32Array | Uint8Array, index: number): number => values[index] ?? 0;

/** The message schedule of one 64-byte block. */
const expand = (block: Uint8Array, words: Uint32Array): void => {
  for (let index = 0; index < 16; index += 1) {
    const offset = index * 4;
    words[index] =
      (at(block, offset) << 24) |
      (at(block, offset + 1) << 16) |
      (at(block, offset + 2) << 8) |
      at(block, offset + 3);
  }
  for (let index = 16; index < 64; index += 1) {
    const w15 = at(words, index - 15);
    const w2 = at(words, index - 2);
    const s0 = rotate(w15, 7) ^ rotate(w15, 18) ^ (w15 >>> 3);
    const s1 = rotate(w2, 17) ^ rotate(w2, 19) ^ (w2 >>> 10);
    words[index] = (at(words, index - 16) + s0 + at(words, index - 7) + s1) >>> 0;
  }
};

/** The 64 rounds of one block, added to the state. `v` holds a to h. */
const rounds = (state: Uint32Array, words: Uint32Array): void => {
  const v = Uint32Array.from(state);
  for (let index = 0; index < 64; index += 1) {
    const e = at(v, 4);
    const a = at(v, 0);
    const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
    const choose = (e & at(v, 5)) ^ (~e & at(v, 6));
    const first = (at(v, 7) + s1 + choose + at(constants, index) + at(words, index)) >>> 0;
    const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
    const majority = (a & at(v, 1)) ^ (a & at(v, 2)) ^ (at(v, 1) & at(v, 2));
    v.copyWithin(1, 0, 7);
    v[4] = (at(v, 4) + first) >>> 0;
    v[0] = (first + s0 + majority) >>> 0;
  }
  for (let index = 0; index < 8; index += 1) {
    state[index] = (at(state, index) + at(v, index)) >>> 0;
  }
};

interface Sha256 {
  readonly update: (bytes: Uint8Array) => void;
  readonly digest: () => Uint8Array;
}

/** A new hash state. `digest` ends the state; a later `update` is a programming error. */
export const makeSha256 = (): Sha256 => {
  const state = Uint32Array.from([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const block = new Uint8Array(64);
  const words = new Uint32Array(64);
  let filled = 0;
  let total = 0;

  const compress = (): void => {
    expand(block, words);
    rounds(state, words);
  };

  const update = (bytes: Uint8Array): void => {
    total += bytes.length;
    let offset = 0;
    while (offset < bytes.length) {
      const take = Math.min(64 - filled, bytes.length - offset);
      block.set(bytes.subarray(offset, offset + take), filled);
      filled += take;
      offset += take;
      if (filled === 64) {
        compress();
        filled = 0;
      }
    }
  };

  const digest = (): Uint8Array => {
    const bits = BigInt(total) * 8n;
    const padding = new Uint8Array((filled < 56 ? 56 : 120) - filled + 8);
    padding[0] = 0x80;
    for (let index = 0; index < 8; index += 1) {
      padding[padding.length - 1 - index] = Number((bits >> BigInt(index * 8)) & 0xffn);
    }
    update(padding);
    const out = new Uint8Array(32);
    for (let index = 0; index < 8; index += 1) {
      const word = state[index] ?? 0;
      out[index * 4] = word >>> 24;
      out[index * 4 + 1] = (word >>> 16) & 0xff;
      out[index * 4 + 2] = (word >>> 8) & 0xff;
      out[index * 4 + 3] = word & 0xff;
    }
    return out;
  };

  return { update, digest };
};

/** The 8-byte big-endian size that `combined_hash/1` puts before each file. */
export const sizePrefix = (size: number): Uint8Array => {
  const bytes = new Uint8Array(8);
  let value = BigInt(size);
  for (let index = 7; index >= 0; index -= 1) {
    bytes[index] = Number(value & 0xffn);
    value >>= 8n;
  }
  return bytes;
};
