/** Port of the envelope case of `ImportersTest`, and the limits of `split/1`. */
import { describe, expect, it } from "@effect/vitest";
import { envelopeMaxBytes, packEnvelope, unpackEnvelope } from "../src/Envelope.ts";
import { searchConsoleMaxBytes } from "../src/SearchConsole.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (text: string): Uint8Array => encoder.encode(text);

const unpackText = (text: string) => {
  const parts = unpackEnvelope(bytes(text));
  return parts === null ? null : [decoder.decode(parts.dates), decoder.decode(parts.filters)];
};

describe("the Search Console envelope", () => {
  it("unpacks exactly the two exports that pack wrote", () => {
    const envelope = packEnvelope(bytes("Date,Clicks\n"), bytes("Filter,Value\n"));
    expect(decoder.decode(envelope)).toBe("IARSC1\n12\nDate,Clicks\nFilter,Value\n");
    expect(unpackText(decoder.decode(envelope))).toEqual(["Date,Clicks\n", "Filter,Value\n"]);
    expect(unpackText("not-an-envelope")).toBeNull();
  });

  it("refuses a size line that is not a whole integer from 1 to the export limit", () => {
    expect(unpackText("IARSC1\n+2\nabcd")).toEqual(["ab", "cd"]);
    expect(unpackText("IARSC1\n0\nabcd")).toBeNull();
    expect(unpackText("IARSC1\n-1\nabcd")).toBeNull();
    expect(unpackText("IARSC1\n2 \nabcd")).toBeNull();
    expect(unpackText("IARSC1\n2")).toBeNull();
    expect(unpackText(`IARSC1\n${searchConsoleMaxBytes + 1}\nab`)).toBeNull();
  });

  it("needs a filters part of 1 byte up to the export limit", () => {
    expect(unpackText("IARSC1\n4\nabcd")).toBeNull();
    const filters = new Uint8Array(searchConsoleMaxBytes + 1);
    expect(unpackEnvelope(packEnvelope(bytes("a"), filters))).toBeNull();
    expect(unpackEnvelope(packEnvelope(bytes("a"), filters.subarray(1)))).not.toBeNull();
    expect(envelopeMaxBytes).toBe(2 * searchConsoleMaxBytes + 64);
  });
});
