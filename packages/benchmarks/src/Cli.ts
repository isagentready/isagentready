/**
 * The argument parsing of the Mix tasks `isagentready.benchmark.create` and
 * `isagentready.benchmark.publish`, as pure functions.
 *
 * `parseOptions` ports the part of `OptionParser.parse/2` with `strict:` that
 * the two tasks use: string and boolean switches, `--name=value`, `--no-name`
 * for a boolean, and `--` as the end of the switches. `parseIsoMillis` ports
 * `DateTime.from_iso8601/1` in the extended format. A test compares both with
 * the Elixir code on fixed argument lists.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { InvalidArguments } from "./Errors.ts";
import { supportedAnalysisVersion, supportedProfile } from "./Waves.ts";

type SwitchKind = "string" | "boolean";

type Switches = Readonly<Record<string, SwitchKind>>;

type OptionValues = ReadonlyMap<string, string | boolean>;

/** `starts_with_number?/1`: the first character is an ASCII digit. */
const startsWithNumber = (text: string): boolean => /^[0-9]/u.test(text);

/** `value_in_tail?/1`: the next argument is a value, not a switch. */
const valueInTail = (next: string): boolean => {
  if (next === "-" || Str.startsWith(next, "- ")) {
    return true;
  }
  return Str.startsWith(next, "-") ? startsWithNumber(Str.slice(next, 1)) : true;
};

/** `split_option/1`: the name before the first `=`, and the value after it. */
const splitOption = (option: string): readonly [string, string | null] => {
  return Option.match(Str.indexOf(option, "="), {
    onNone: () => [option, null],
    onSome: (index) => [Str.slice(option, 0, index), Str.slice(option, index + 1)],
  });
};

/** A switch name as `OptionParser` turns it into a key: dashes become underscores. */
const switchKey = (switches: Switches, name: string): string | null => {
  const key = Str.replaceAll(name, "-", "_");
  return Rec.has(switches, key) ? key : null;
};

type SwitchStep =
  | {
      readonly kind: "set";
      readonly key: string;
      readonly value: string | boolean;
      readonly consumed: number;
    }
  | { readonly kind: "invalid" };

/** A `--no-name` switch: only for a boolean, and never with a value. */
const negatedStep = (switches: Switches, name: string, value: string | null): SwitchStep | null => {
  const negated = Str.startsWith(name, "no-") ? switchKey(switches, Str.slice(name, 3)) : null;
  if (negated === null || switches[negated] !== "boolean") {
    return null;
  }
  return value === null
    ? { kind: "set", key: negated, value: false, consumed: 1 }
    : { kind: "invalid" };
};

/** A boolean switch: no value is `true`; an inline value must be `true` or `false`. */
const booleanStep = (key: string, value: string | null): SwitchStep => {
  if (value === null) {
    return { kind: "set", key, value: true, consumed: 1 };
  }
  return value === "true" || value === "false"
    ? { kind: "set", key, value: value === "true", consumed: 1 }
    : { kind: "invalid" };
};

/** A string switch: the inline value, or the next argument when it is a value. */
const stringStep = (key: string, value: string | null, next: string | undefined): SwitchStep => {
  if (value !== null) {
    return { kind: "set", key, value, consumed: 1 };
  }
  return next !== undefined && valueInTail(next)
    ? { kind: "set", key, value: next, consumed: 2 }
    : { kind: "invalid" };
};

/** `next_with_config/2` for one `--name` or `--name=value` argument. */
const switchStep = (switches: Switches, option: string, next: string | undefined): SwitchStep => {
  const [name, value] = splitOption(option);
  if (Str.includes(name, "_")) {
    return { kind: "invalid" };
  }
  const negated = negatedStep(switches, name, value);
  if (negated !== null) {
    return negated;
  }
  const key = switchKey(switches, name);
  if (key === null) {
    return { kind: "invalid" };
  }
  return switches[key] === "boolean" ? booleanStep(key, value) : stringStep(key, value, next);
};

/** A single-dash argument: `-`, `- text` and `-<digit>...` are values, the rest is an unknown alias. */
const isPlainDashArgument = (argument: string): boolean => {
  const [option, value] = splitOption(Str.slice(argument, 1));
  return (
    argument === "-" ||
    Str.startsWith(argument, "- ") ||
    (value === null && startsWithNumber(option))
  );
};

/**
 * `OptionParser.parse/2` with `strict:`. The last value of a repeated switch
 * wins. `None` when an argument is invalid or unknown.
 */
export const parseOptions = (
  args: ReadonlyArray<string>,
  switches: Switches,
): Option.Option<OptionValues> => {
  const values = new Map<string, string | boolean>();
  let index = 0;
  while (index < args.length) {
    const argument = args[index] ?? "";
    if (argument === "--") {
      return Option.some(values);
    }
    if (Str.startsWith(argument, "--")) {
      const step = switchStep(switches, Str.slice(argument, 2), args[index + 1]);
      if (step.kind === "invalid") {
        return Option.none();
      }
      values.set(step.key, step.value);
      index += step.consumed;
    } else if (Str.startsWith(argument, "-") && !isPlainDashArgument(argument)) {
      return Option.none();
    } else {
      index += 1;
    }
  }
  return Option.some(values);
};

/** `Calendar.ISO.days_in_month/2`. */
const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
};

/** `parse_offset/6`: hours 00 to 23, minutes 00 to 59, and nothing after them. */
const offsetSeconds = (
  sign: number,
  hours: string,
  minutes: string,
  rest: string,
): number | null => {
  if (rest !== "" || !/^[0-2][0-9]$/u.test(hours) || !/^[0-5][0-9]$/u.test(minutes)) {
    return null;
  }
  const hour = Number(hours);
  return hour < 24 ? sign * (hour * 60 + Number(minutes)) * 60 : null;
};

/** `parse_offset/1`: the first clause whose shape matches decides. `null` for an error or no offset. */
const parseOffset = (text: string): number | null => {
  if (text === "Z") {
    return 0;
  }
  if (text === "-00:00" || (text[0] !== "+" && text[0] !== "-")) {
    return null;
  }
  const sign = text[0] === "-" ? -1 : 1;
  const [hours, minutes, rest] = offsetShape(text);
  return offsetSeconds(sign, hours, minutes, rest);
};

/** The hours, minutes and rest of `±hh:mm`, `±hhmm` or `±hh`, in the clause order of Elixir. */
const offsetShape = (text: string): readonly [string, string, string] => {
  if (text.length >= 6 && text[3] === ":") {
    return [Str.slice(text, 1, 3), Str.slice(text, 4, 6), Str.slice(text, 6)];
  }
  if (text.length >= 5) {
    return [Str.slice(text, 1, 3), Str.slice(text, 3, 5), Str.slice(text, 5)];
  }
  return [Str.slice(text, 1, 3), "00", Str.slice(text, 3)];
};

const isoDateTime =
  /^([+-]?)([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:[.,]([0-9]+))?(.*)$/u;

/**
 * `DateTime.from_iso8601/1` and then `DateTime.to_unix(at, :millisecond)`.
 * `null` when Elixir refuses the text. The fraction keeps 6 digits, and the
 * milliseconds round down, as Elixir does.
 */
export const parseIsoMillis = (text: string): number | null => {
  const match = isoDateTime.exec(text);
  const offset = parseOffset(match?.[9] ?? "");
  if (match === null || offset === null) {
    return null;
  }
  const year = (match[1] === "-" ? -1 : 1) * Number(match[2]);
  const [month, day, hour, minute, second] = [
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    Number(match[7]),
  ];
  if (!validDate(year, month, day) || !validTime(hour, minute, second)) {
    return null;
  }
  const micros = Number(Str.padEnd(Str.slice(match[8] ?? "", 0, 6), 6, "0"));
  const local = DateTime.toEpochMillis(
    DateTime.makeUnsafe({ year, month, day, hour, minute, second, millisecond: 0 }),
  );
  return local - offset * 1_000 + Math.floor(micros / 1_000);
};

/** `Calendar.ISO.valid_time?/4`: no leap second. */
const validTime = (hour: number, minute: number, second: number): boolean =>
  hour <= 23 && minute <= 59 && second <= 59;

/** `Calendar.ISO.valid_date?/3`. */
const validDate = (year: number, month: number, day: number): boolean =>
  month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);

const createSwitches: Switches = {
  version: "string",
  cohort: "string",
  methodology: "string",
  profile: "string",
  analysis: "string",
  rescan_at: "string",
};

const publishSwitches: Switches = { version: "string", confirm: "boolean" };

const stringOption = (values: OptionValues, key: string): string | null => {
  const value = values.get(key);
  return typeof value === "string" ? value : null;
};

/** The arguments of `createWave`. */
export interface CreateArguments {
  readonly version: string;
  readonly cohortVersion: string;
  readonly methodologyVersion: string;
  readonly profile: string;
  readonly analysisVersion: string;
  readonly intendedRescanAt: number;
}

/** `isagentready.benchmark.create`: the checks in the order of the Mix task. */
export const parseCreateArguments = (
  args: ReadonlyArray<string>,
): Effect.Effect<CreateArguments, InvalidArguments> =>
  Effect.gen(function* () {
    const parsed = parseOptions(args, createSwitches);
    if (Option.isNone(parsed)) {
      return yield* new InvalidArguments({ problem: "invalid_options" });
    }
    const values = parsed.value;
    const rescanAt = stringOption(values, "rescan_at");
    if (rescanAt === null) {
      return yield* new InvalidArguments({ problem: "missing_rescan_at" });
    }
    const intendedRescanAt = parseIsoMillis(rescanAt);
    if (intendedRescanAt === null) {
      return yield* new InvalidArguments({ problem: "invalid_rescan_at" });
    }
    const [version, cohortVersion, methodologyVersion] = [
      stringOption(values, "version"),
      stringOption(values, "cohort"),
      stringOption(values, "methodology"),
    ];
    if (version === null) {
      return yield* new InvalidArguments({ problem: "missing_version" });
    }
    if (cohortVersion === null) {
      return yield* new InvalidArguments({ problem: "missing_cohort" });
    }
    if (methodologyVersion === null) {
      return yield* new InvalidArguments({ problem: "missing_methodology" });
    }
    return {
      version,
      cohortVersion,
      methodologyVersion,
      profile: stringOption(values, "profile") ?? supportedProfile,
      analysisVersion: stringOption(values, "analysis") ?? supportedAnalysisVersion,
      intendedRescanAt,
    };
  });

/** `isagentready.benchmark.publish`: a version, and `--confirm` to really publish. */
export const parsePublishArguments = (
  args: ReadonlyArray<string>,
): Effect.Effect<{ readonly version: string; readonly confirmed: boolean }, InvalidArguments> =>
  Effect.gen(function* () {
    const parsed = parseOptions(args, publishSwitches);
    if (Option.isNone(parsed)) {
      return yield* new InvalidArguments({ problem: "invalid_options" });
    }
    const version = stringOption(parsed.value, "version");
    if (version === null) {
      return yield* new InvalidArguments({ problem: "missing_version" });
    }
    return { version, confirmed: parsed.value.get("confirm") === true };
  });
