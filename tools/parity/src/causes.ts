/**
 * The cause of each difference between a TypeScript scan and the recorded
 * Elixir scan. The difference report groups the differences by cause:
 *
 * - `timing`: the recorded scan hit a deadline (a timeout checkpoint, a
 *   crashed or timed-out checker), or a call stalled in the replay. A
 *   timeout checkpoint of the port alone is no proof: a probe that dies
 *   with a defect gives the same checkpoint.
 * - `html parser`: parse5 builds the browser tree where Floki builds the
 *   Mochiweb tree.
 * - `deliberate correction`: a decision of the port, named in `decision`.
 * - `representation`: Unicode or number representation.
 * - `port defect` and `elixir defect`: a defect, with a fix or a finding.
 * - `follows`: a score, a grade, a profile or a component that follows from
 *   a status or score difference of a checkpoint of the same scan.
 * - `unclassified`: a difference that no rule explains yet. The report
 *   lists these for a person to read.
 *
 * The rules name checkpoints and fields only. They hold no domain and no
 * page content, so this file can be public.
 */
import { isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { updatedAdvice } from "./advice-updates.ts";
import { canonicalJson, type Difference } from "./compare.ts";

type Cause =
  | "timing"
  | "html parser"
  | "deliberate correction"
  | "representation"
  | "port defect"
  | "elixir defect"
  | "follows"
  | "unclassified";

export interface Classified extends Difference {
  readonly cause: Cause;
  /** The decision of a deliberate correction, the defect, or the rule that matched. */
  readonly note: string;
}

/** What the rules know about the scan of the difference. */
interface SiteFacts {
  readonly misses: number;
  readonly stalled: number;
  readonly elixir: JsonValue;
  readonly port: JsonValue;
}

const textOf = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

const checkpointsOf = (result: JsonValue): ReadonlyArray<JsonValue> => {
  const categories = isJsonObject(result) ? result["categories"] : undefined;
  return Arr.flatMap(isJsonArray(categories) ? categories : [], (category) => {
    const checkpoints = isJsonObject(category) ? category["checkpoints"] : undefined;
    return isJsonArray(checkpoints) ? checkpoints : [];
  });
};

const checkpointOf = (result: JsonValue, id: string): JsonValue | undefined =>
  Arr.findFirst(checkpointsOf(result), (item) =>
    isJsonObject(item) ? item["id"] === id : false,
  ).pipe((found) => (found._tag === "Some" ? found.value : undefined));

/** A checkpoint that shows a deadline of the scan. */
const isTimeout = (checkpoint: JsonValue | undefined): boolean => {
  if (!isJsonObject(checkpoint)) {
    return false;
  }
  const id = textOf(checkpoint["id"]);
  const details = textOf(checkpoint["details"]);
  return (
    textOf(checkpoint["name"]) === "Endpoint check timed out" ||
    textOf(checkpoint["reason_code"]) === "check_timed_out" ||
    (Str.endsWith(id, ".error") && Str.includes(details, "timed out")) ||
    Str.includes(details, "timed out")
  );
};

const keysOf = (value: { readonly [key: string]: JsonValue }): ReadonlyArray<string> =>
  Arr.map(Rec.toEntries(value), ([key]) => key);

const truncationMarker = "…[truncated]";

const sameJson = (left: JsonValue | undefined, right: JsonValue | undefined): boolean =>
  left !== undefined && right !== undefined && canonicalJson(left) === canonicalJson(right);

/** A text that ends in the marker: the part before the marker starts `whole`. */
const isCutText = (whole: string, cut: string): boolean =>
  Str.endsWith(cut, truncationMarker) &&
  Str.startsWith(whole, Str.slice(cut, 0, cut.length - truncationMarker.length));

/** The key of `whole` that `key` keeps or cuts. */
const keyOf = (whole: { readonly [key: string]: JsonValue }, key: string): string | undefined =>
  Rec.has(whole, key)
    ? key
    : Arr.findFirst(keysOf(whole), (candidate) => isCutText(candidate, key)).pipe((found) =>
        found._tag === "Some" ? found.value : undefined,
      );

/** A list after the limits: the kept items are cut forms, and the marker ends a shorter list. */
const isCutList = (whole: ReadonlyArray<JsonValue>, cut: ReadonlyArray<JsonValue>): boolean => {
  const marked = cut[cut.length - 1] === truncationMarker;
  const kept = marked ? cut.length - 1 : cut.length;
  return (
    kept <= whole.length &&
    (marked || kept === whole.length) &&
    Arr.every(Arr.take(cut, kept), (item, index) => isCutOf(whole[index], item))
  );
};

/** An object after the limits: each kept key and value is a cut form, and the marker key marks dropped keys. */
const isCutObject = (
  whole: { readonly [key: string]: JsonValue },
  cut: { readonly [key: string]: JsonValue },
): boolean => {
  const marked = cut[truncationMarker] === true;
  const keys = Arr.filter(keysOf(cut), (key) => key !== truncationMarker);
  return (
    (marked || keys.length === keysOf(whole).length) &&
    Arr.every(keys, (key) => {
      const wholeKey = keyOf(whole, key);
      return wholeKey !== undefined && isCutOf(whole[wholeKey], cut[key]);
    })
  );
};

/**
 * Whether `cut` is `whole` after the size limits of `site-values.ts`: each
 * value is the same, a cut text, or the marker in place of the value or of
 * the items and keys after the limit. A value that differs in another way is
 * no cut.
 */
const isCutOf = (whole: JsonValue | undefined, cut: JsonValue | undefined): boolean => {
  if (cut === truncationMarker || sameJson(whole, cut)) {
    return true;
  }
  if (typeof cut === "string" && typeof whole === "string") {
    return isCutText(whole, cut);
  }
  if (isJsonArray(cut) && isJsonArray(whole)) {
    return isCutList(whole, cut);
  }
  return isJsonObject(cut) && isJsonObject(whole) && isCutObject(whole, cut);
};

/** Whether the port value holds the marker. */
const holdsMarker = (value: JsonValue | undefined): boolean =>
  value !== undefined && Str.includes(canonicalJson(value), truncationMarker);

/** A rule: a test on a difference, and the cause and note it gives. */
interface Rule {
  readonly matches: (difference: Difference, facts: SiteFacts) => boolean;
  readonly cause: Cause;
  readonly note: string;
}

const derivedScopes = ["overall_score", "letter_grade", "profiles", "score_components"];

const isDerived = (difference: Difference): boolean =>
  Arr.contains(derivedScopes, difference.scope) ||
  (Str.startsWith(difference.scope, "categories.") &&
    Arr.contains(
      ["score", "percentage", "letter_grade", "max_score", "available", "completeness"],
      difference.field,
    ));

/** A count of characters: the value of a `text_length` key, or `N chars`. */
const charCounts = /("text_length":)([0-9]+)|([0-9]+)( chars)/g;

/** The counts of characters in a value, and the value with each of these counts replaced. */
const countsOf = (value: JsonValue | undefined): readonly [string, ReadonlyArray<number>] => {
  const text = typeof value === "string" ? value : value === undefined ? "" : canonicalJson(value);
  const matches = Array.from(Str.matchAll(text, charCounts));
  let shape = "";
  let last = 0;
  for (const match of matches) {
    const index = match.index ?? 0;
    const counted = match[1] === undefined ? `#${match[4] ?? ""}` : `${match[1]}#`;
    shape = `${shape}${Str.slice(text, last, index)}${counted}`;
    last = index + match[0].length;
  }
  return [
    `${shape}${Str.slice(text, last)}`,
    Arr.map(matches, (match) => Number(match[2] ?? match[3])),
  ];
};

/**
 * Whether two values differ only in counts of characters (`text_length`,
 * `N chars`), each by at most 1 percent. Each other part of the values,
 * also each other number, is the same.
 */
const onlyCharCountsDiffer = (
  elixir: JsonValue | undefined,
  port: JsonValue | undefined,
): boolean => {
  const [elixirShape, elixirCounts] = countsOf(elixir);
  const [portShape, portCounts] = countsOf(port);
  return (
    elixirCounts.length > 0 &&
    elixirShape === portShape &&
    elixirCounts.length === portCounts.length &&
    Arr.every(elixirCounts, (count, index) => {
      const other = portCounts[index] ?? -1;
      return Math.abs(count - other) <= Math.max(1, count / 100);
    })
  );
};

/** Two counts (numbers or decimal texts) that differ by at most `slack`, or by 1 percent when `slack` is 0. */
const smallCountDifference = (
  elixir: JsonValue | undefined,
  port: JsonValue | undefined,
  slack: number,
): boolean => {
  const left = Number(elixir);
  const right = Number(port);
  return (
    Number.isInteger(left) &&
    Number.isInteger(right) &&
    left !== right &&
    Math.abs(left - right) <= (slack === 0 ? Math.max(1, left / 100) : slack)
  );
};

/** The checkpoints of the category of checkpoint `id` (`1.2` belongs to the checkpoints `1.*`). */
const categoryOf = (result: JsonValue, id: string): ReadonlyArray<JsonValue> => {
  const prefix = `${Str.split(id, ".")[0] ?? ""}.`;
  return Arr.filter(checkpointsOf(result), (item) =>
    isJsonObject(item) ? Str.startsWith(textOf(item["id"]), prefix) : false,
  );
};

/** Whether the category of checkpoint `id` holds a timeout or an error checkpoint. */
const categoryHitDeadline = (result: JsonValue, id: string): boolean =>
  Arr.some(categoryOf(result, id), isTimeout);

/** Whether the recorded scan hit a deadline anywhere: then its replay is unstable. */
const hasDeadline = (result: JsonValue): boolean => Arr.some(checkpointsOf(result), isTimeout);

const reasonOf = (value: JsonValue | undefined): string => textOf(value);

/** An Elixir reason with the error code of an MCP server (inspect.ts). */
const codedReason = /^\{:(modern_discovery_error|resource_read_error), .*\}$/s;

/**
 * The rules, in order. The first rule that matches gives the cause. The
 * deliberate corrections come first: they hold in each scan. The rules name
 * checkpoints and fields only.
 */
const rules: ReadonlyArray<Rule> = [
  {
    matches: (difference) => {
      const updated =
        difference.id === null
          ? undefined
          : updatedAdvice(difference.id, difference.field, difference.elixir);
      return (
        updated !== undefined &&
        difference.port !== undefined &&
        canonicalJson(updated) === canonicalJson(difference.port)
      );
    },
    cause: "deliberate correction",
    note: "the advice text follows the current standard (advice-updates.ts)",
  },
  {
    matches: (difference) =>
      holdsMarker(difference.port) && isCutOf(difference.elixir, difference.port),
    cause: "deliberate correction",
    note: "size limits on site values (site-values.ts)",
  },
  {
    // The Elixir reason holds the error code of the MCP server, for example
    // `{:modern_discovery_error, -32602}`. The port keeps the code in
    // `observed` and gives the closed atom (inspect.ts).
    matches: (difference) => {
      const coded = codedReason.exec(reasonOf(difference.elixir));
      return (
        difference.id === "4.20" && coded !== null && reasonOf(difference.port) === `:${coded[1]}`
      );
    },
    cause: "deliberate correction",
    note: "a reason never holds text from the site (agent-protocols/inspect.ts)",
  },
  {
    matches: (difference) =>
      difference.id === "4.20" &&
      difference.path === "observed.server_error_code" &&
      difference.elixir === undefined,
    cause: "deliberate correction",
    note: "the error code of the MCP server is data in observed (agent-protocols/inspect.ts)",
  },
  {
    // `html_head_advertised` reads the place of the `link` element. An
    // element that may not be in a head (for example `img`) closes the head
    // in the browser tree, so parse5 puts a later `link` in the body.
    matches: (difference) =>
      difference.id === "4.21" && Str.endsWith(difference.path, "html_head_advertised"),
    cause: "html parser",
    note: "an element that closes the head moves a later link into the body",
  },
  {
    // The browser tree rebuilds an `a` element that the markup leaves open
    // across a block (the adoption agency algorithm of HTML5), so parse5 can
    // hold one link more than the markup has `a` tags. Mochiweb does not.
    matches: (difference) =>
      difference.id === "3.7" &&
      (difference.path === "observed.links" || difference.path === "details_bindings.total") &&
      Number(difference.port) > Number(difference.elixir) &&
      smallCountDifference(difference.elixir, difference.port, 2),
    cause: "html parser",
    note: "the browser tree rebuilds a misnested a element",
  },
  {
    matches: (difference) =>
      (Str.endsWith(difference.path, "text_length") &&
        smallCountDifference(difference.elixir, difference.port, 0)) ||
      onlyCharCountsDiffer(difference.elixir, difference.port),
    cause: "representation",
    note: "grapheme counts: Intl.Segmenter applies the Unicode 15.1 rule for Indic conjuncts (Tamil, Kannada, Devanagari); the foundation keeps it",
  },
  {
    // The recorded scan shows the deadline, or the replay stalled a call
    // where the recording stalled. A timeout checkpoint of the port alone
    // can come from a probe that died, so it needs a stalled call.
    matches: (difference, facts) =>
      difference.id !== null &&
      (isTimeout(checkpointOf(facts.elixir, difference.id)) ||
        categoryHitDeadline(facts.elixir, difference.id) ||
        (facts.stalled > 0 &&
          (isTimeout(checkpointOf(facts.port, difference.id)) ||
            categoryHitDeadline(facts.port, difference.id))) ||
        ((facts.misses > 0 || facts.stalled > 0) && hasDeadline(facts.elixir))),
    cause: "timing",
    note: "the checkpoint, its category or a call of the replay hit a deadline of the recorded scan",
  },
];

/** The cause of one difference, before the derived fields. */
const causeOf = (difference: Difference, facts: SiteFacts): Classified => {
  const rule = Arr.findFirst(rules, (candidate) => candidate.matches(difference, facts));
  return rule._tag === "Some"
    ? { ...difference, cause: rule.value.cause, note: rule.value.note }
    : { ...difference, cause: "unclassified", note: "" };
};

/**
 * A difference that can change a score: the status or the score of a
 * checkpoint, or a checkpoint that only one scan has.
 */
const changesScore = (difference: Difference): boolean =>
  difference.id !== null &&
  (Arr.contains(["status", "score", "max_score"], difference.field) || difference.path === "");

/**
 * The cause of each difference of one scan. A derived field follows from the
 * status and score differences of the checkpoints of the scan. Without such a
 * difference, a derived difference is unclassified.
 */
export const classify = (
  differences: ReadonlyArray<Difference>,
  facts: SiteFacts,
): ReadonlyArray<Classified> => {
  const direct = Arr.map(
    Arr.filter(differences, (difference) => !isDerived(difference)),
    (difference) => causeOf(difference, facts),
  );
  const scored = Arr.filter(direct, changesScore);
  const causes = [...new Set(Arr.map(scored, (item) => item.cause))].sort();
  const derived = Arr.map(Arr.filter(differences, isDerived), (difference): Classified =>
    scored.length === 0
      ? { ...difference, cause: "unclassified", note: "no checkpoint status or score differs" }
      : { ...difference, cause: "follows", note: Arr.join(causes, ", ") },
  );
  return [...direct, ...derived];
};
