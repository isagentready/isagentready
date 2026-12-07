import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { printPdfOnce } from "../src/rendering/printOnce.ts";
import { RenderSlots } from "../src/rendering/services.ts";
import { makeRenderRecorder, renderTestServices } from "./support/rendering.ts";

const KEY = "site-audits/00000000-0000-4000-8000-000000000001/1.pdf";

describe("printPdfOnce", () => {
  it.effect("prints and stores one PDF, then serves the stored one", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRenderRecorder;
      yield* Effect.gen(function* () {
        const first = yield* printPdfOnce({ key: KEY, html: "<html>audit</html>" });
        const second = yield* printPdfOnce({ key: KEY, html: "<html>audit</html>" });
        expect(new TextDecoder().decode(first.slice(0, 5))).toBe("%PDF-");
        expect(second).toEqual(first);
        expect((yield* Ref.get(recorder.prints)).length).toBe(1);
        expect(recorder.objects.get(KEY)?.contentType).toBe("application/pdf");
        expect((yield* Ref.get(recorder.gate)).slots).toEqual({});
      }).pipe(
        Effect.provide(Layer.merge(renderTestServices(recorder), SecureRandom.layerWebCrypto)),
      );
    }),
  );

  it.effect("fails with RenderBusy when the gate is full, and prints nothing", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRenderRecorder;
      yield* Ref.set(recorder.gate, {
        slots: { a: Number.MAX_SAFE_INTEGER, b: Number.MAX_SAFE_INTEGER },
        day: "",
        counted: [],
      });
      const error = yield* Effect.flip(
        printPdfOnce({ key: KEY, html: "<html></html>" }).pipe(
          Effect.provide(Layer.merge(renderTestServices(recorder), SecureRandom.layerWebCrypto)),
        ),
      );
      expect(error._tag).toBe("@isagentready/api/RenderBusy");
      expect((yield* Ref.get(recorder.prints)).length).toBe(0);
    }),
  );

  it.effect("stores nothing when the browser returns no PDF, and frees the slot", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRenderRecorder;
      yield* Ref.set(recorder.script, ["html"]);
      const error = yield* Effect.flip(
        printPdfOnce({ key: KEY, html: "<html></html>" }).pipe(
          Effect.provide(Layer.merge(renderTestServices(recorder), SecureRandom.layerWebCrypto)),
        ),
      );
      expect(error._tag).toBe("@isagentready/api/RenderFailed");
      expect(recorder.objects.size).toBe(0);
      expect((yield* Ref.get(recorder.gate)).slots).toEqual({});
    }),
  );

  it.effect("gives two calls with one key two slots of the gate", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRenderRecorder;
      // One slot is free: the second call of the same key must not share it.
      yield* Ref.set(recorder.gate, {
        slots: { a: Number.MAX_SAFE_INTEGER },
        day: "",
        counted: [],
      });
      yield* Effect.gen(function* () {
        const slots = yield* RenderSlots;
        // An in-flight print of the same key holds the last slot.
        const first = yield* slots.acquire(KEY);
        expect(first._tag).toBe("Granted");
        const error = yield* Effect.flip(printPdfOnce({ key: KEY, html: "<html></html>" }));
        expect(error._tag).toBe("@isagentready/api/RenderBusy");
        expect((yield* Ref.get(recorder.prints)).length).toBe(0);
      }).pipe(
        Effect.provide(Layer.merge(renderTestServices(recorder), SecureRandom.layerWebCrypto)),
      );
    }),
  );
});
