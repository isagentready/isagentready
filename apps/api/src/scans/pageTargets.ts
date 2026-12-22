/** The page target of a submitted URL, and its row. A read creates no target. */
import type { QueryError } from "@isagentready/db/Errors";
import { type Page, PageScanning } from "@isagentready/db/PageScanning";
import type { PageTargetRow } from "@isagentready/db/Rows";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { pageTarget } from "./target.ts";

/** The page of a URL, or the text of the refusal. */
export const pageOf = (url: string): Result.Result<Page, string> => {
  const target = pageTarget(url);
  return target.ok
    ? Result.succeed({
        domain: target.domain,
        origin: Str.slice(0, -1)(target.url),
        path: target.path,
      })
    : Result.fail(target.message);
};

/** The target of a page. The scheme is part of the key. */
export const findPageTarget = (
  page: Page,
): Effect.Effect<Option.Option<PageTargetRow>, QueryError, PageScanning> =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    const targets = yield* pageScanning.targetsByDomain(page.domain, page.path);
    return Arr.findFirst(targets, ({ origin }) => origin === page.origin);
  });
