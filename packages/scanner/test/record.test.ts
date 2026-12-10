import { describe, expect, it } from "@effect/vitest";
import { emptyRecord, setOwn } from "../src/record.ts";

describe("record", () => {
  it("sets prototype-named keys as own data properties on null-prototype and plain objects", () => {
    const nullProto = emptyRecord<unknown>();
    setOwn(nullProto, "__proto__", { x: 1 });
    setOwn(nullProto, "constructor", "c");
    setOwn(nullProto, "toString", "t");
    setOwn(nullProto, "a", 1);
    setOwn(nullProto, "a", 2);
    expect(Object.getPrototypeOf(nullProto)).toBeNull();
    expect(Reflect.ownKeys(nullProto)).toEqual(["__proto__", "constructor", "toString", "a"]);
    expect(nullProto["__proto__"]).toEqual({ x: 1 });
    expect(nullProto["a"]).toBe(2);
    expect(Object.getOwnPropertyDescriptor(nullProto, "__proto__")).toEqual({
      value: { x: 1 },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const plain: Record<string, unknown> = {};
    setOwn(plain, "__proto__", { y: 2 });
    expect(Object.getPrototypeOf(plain)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(plain, "__proto__")?.value).toEqual({ y: 2 });
  });

  it("defines an own property even through a null-prototype Proxy with a no-op set trap", () => {
    const target = emptyRecord<number>();
    const proxy = new Proxy(target, { set: () => true });
    setOwn(proxy, "x", 1);
    expect(Object.getOwnPropertyDescriptor(target, "x")?.value).toBe(1);
  });
});
