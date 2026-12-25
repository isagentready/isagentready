/**
 * The fixed-size block buffer for response bodies.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { expectLinearTimeAt, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { appendBody, bodyBlockSize, bodyBytes, emptyBody } from "../src/BodyBuffer.ts";

const filled = (length: number, seed: number): Uint8Array => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = (seed + i) & 0xff;
  }
  return bytes;
};

describe("BodyBuffer", () => {
  it("concatenates pieces of mixed sizes in order", () => {
    const sizes = [0, 1, 7, 65_535, 65_536, 65_537, 200_000];
    const pieces = Arr.map(sizes, (length, index) => filled(length, index * 31 + 1));
    const buffer = emptyBody();
    for (const piece of pieces) {
      appendBody(buffer, piece);
    }

    const total = Arr.reduce(sizes, 0, (sum, length) => sum + length);
    const expected = new Uint8Array(total);
    let offset = 0;
    for (const piece of pieces) {
      expected.set(piece, offset);
      offset += piece.length;
    }

    expect(buffer.size).toBe(total);
    expect(bodyBytes(buffer)).toEqual(expected);
  });

  it("bounds the block count for 2 000 000 one-byte appends", () => {
    const count = 2_000_000;
    const buffer = emptyBody();
    const byte = new Uint8Array([0x61]);
    for (let i = 0; i < count; i += 1) {
      appendBody(buffer, byte);
    }

    expect(buffer.size).toBe(count);
    expect(buffer.blocks.length).toBeLessThanOrEqual(Math.ceil(count / bodyBlockSize) + 1);
    const out = bodyBytes(buffer);
    expect(out.length).toBe(count);
    expect(out[0]).toBe(0x61);
    expect(out[count - 1]).toBe(0x61);
  });

  it("stores a piece larger than a block without splitting it into small blocks", () => {
    const buffer = emptyBody();
    const large = filled(200_000, 7);
    appendBody(buffer, large);

    expect(buffer.size).toBe(200_000);
    expect(buffer.blocks.length).toBeLessThanOrEqual(2);
    expect(bodyBytes(buffer)).toEqual(large);
  });

  it(
    "appends many one-byte pieces in linear time",
    () => {
      const byte = new Uint8Array([0x78]);
      expectLinearTimeAt((scale) => {
        const buffer = emptyBody();
        const count = 50_000 * scale;
        for (let i = 0; i < count; i += 1) {
          appendBody(buffer, byte);
        }
        return bodyBytes(buffer);
      });
    },
    heavyTestTimeout,
  );

  it("copies small pieces so later mutation of the source does not change the buffer", () => {
    const buffer = emptyBody();
    const source = new Uint8Array([1, 2, 3, 4]);
    appendBody(buffer, source);
    source.fill(9);

    expect(bodyBytes(buffer)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});
