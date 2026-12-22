/**
 * The advice texts of checkpoints that changed after the Elixir recordings.
 * A standards review corrects a link, a name or a code example and keeps
 * each score. The recorded Elixir result holds the old text. Each update
 * names a checkpoint, a field of that checkpoint, the recorded text and the
 * current text. The updates name checkpoints and fields only, so this file
 * can be public.
 */
import { isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";

interface AdviceUpdate {
  readonly id: string;
  readonly field: string;
  readonly from: string;
  readonly to: string;
}

type JsonObject = Readonly<Record<string, JsonValue>>;

/** The updates, by checkpoint and field. A text can hold `from` more than one time. */
const adviceUpdates: ReadonlyArray<AdviceUpdate> = [
  // Standards review of 2026-12-22: the old OpenAI page returns 404.
  {
    id: "1.2",
    field: "references",
    from: "OpenAI GPTBot documentation",
    to: "OpenAI crawlers and user agents",
  },
  {
    id: "1.2",
    field: "references",
    from: "https://platform.openai.com/docs/bots/gptbot",
    to: "https://developers.openai.com/api/docs/bots",
  },
  // llms.txt v2.1: the file starts with one H1 that names the site.
  { id: "1.4", field: "code_example", from: "# /llms.txt\n", to: "" },
  { id: "1.4", field: "code_example", from: "\n## Optional\n", to: "\n## Updates\n" },
  // No vendor documents a noai directive.
  {
    id: "1.5",
    field: "why",
    from: "Restrictive directives like noindex or noai prevent AI systems from using your content.",
    to: "Restrictive directives like noindex or nosnippet can keep your content out of search results and AI answers.",
  },
];

const updatedText = (updates: ReadonlyArray<AdviceUpdate>, text: string): string =>
  Arr.reduce(updates, text, (out, update) => Str.replaceAll(update.from, update.to)(out));

const updatedJson = (updates: ReadonlyArray<AdviceUpdate>, value: JsonValue): JsonValue => {
  if (typeof value === "string") {
    return updatedText(updates, value);
  }
  if (isJsonArray(value)) {
    return Arr.map(value, (item) => updatedJson(updates, item));
  }
  if (isJsonObject(value)) {
    return Rec.map(value, (item) => updatedJson(updates, item));
  }
  return value;
};

/** A value of `field` of checkpoint `id` with the current advice texts. */
export const updatedAdvice = (
  id: string,
  field: string,
  value: JsonValue | undefined,
): JsonValue | undefined => {
  const updates = Arr.filter(adviceUpdates, (update) => update.id === id && update.field === field);
  return value === undefined || updates.length === 0 ? value : updatedJson(updates, value);
};

const updatedCheckpoint = (value: JsonObject, id: string): JsonObject =>
  Rec.map(value, (item, field) => updatedAdvice(id, field, withAdviceUpdates(item)) ?? item);

/** A recorded result with the current advice texts in each checkpoint. */
export const withAdviceUpdates = (value: JsonValue): JsonValue => {
  if (isJsonArray(value)) {
    return Arr.map(value, withAdviceUpdates);
  }
  if (!isJsonObject(value)) {
    return value;
  }
  const id = value["id"];
  return typeof id === "string"
    ? updatedCheckpoint(value, id)
    : Rec.map(value, (item) => withAdviceUpdates(item));
};
