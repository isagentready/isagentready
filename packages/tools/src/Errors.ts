/**
 * The typed errors of the free tools. A page maps each tag to its own
 * message. No error carries text from the visitor or from the fetched site.
 */
import * as Schema from "effect/Schema";

const tag = <const Name extends string>(name: Name): `@isagentready/tools/${Name}` =>
  `@isagentready/tools/${name}`;

/** The domain or URL input is not a valid scan target. */
export class InvalidTarget extends Schema.TaggedError<InvalidTarget>()(tag("InvalidTarget"), {}) {}

/** Pasted text is empty. */
export class EmptyInput extends Schema.TaggedError<EmptyInput>()(tag("EmptyInput"), {}) {}

/** Pasted text is over the byte limit of the tool. */
export class InputTooLarge extends Schema.TaggedError<InputTooLarge>()(tag("InputTooLarge"), {
  maxBytes: Schema.Finite,
}) {}

/** The caller spent its free-tool quota. `retryAfterSeconds` is the wait until the window resets. */
export class ToolRateLimited extends Schema.TaggedError<ToolRateLimited>()(tag("ToolRateLimited"), {
  retryAfterSeconds: Schema.Finite,
}) {}

/** The tool ran out of its total time budget. */
export class ToolTimeout extends Schema.TaggedError<ToolTimeout>()(tag("ToolTimeout"), {}) {}

/** The tool tried more requests than its budget allows. */
export class RequestBudgetExceeded extends Schema.TaggedError<RequestBudgetExceeded>()(
  tag("RequestBudgetExceeded"),
  { budget: Schema.Finite },
) {}

/** The site did not answer: a network error, a DNS error or a refused private address. */
export class Unreachable extends Schema.TaggedError<Unreachable>()(tag("Unreachable"), {}) {}

/** The site answered with a status that the tool cannot use. */
export class UnexpectedStatus extends Schema.TaggedError<UnexpectedStatus>()(
  tag("UnexpectedStatus"),
  { status: Schema.Finite },
) {}

/** robots.txt answered with a server error (5xx). Crawlers then treat the site as blocked. */
export class RobotsServerError extends Schema.TaggedError<RobotsServerError>()(
  tag("RobotsServerError"),
  { status: Schema.Finite },
) {}

/** robots.txt answered with an HTML document. */
export class NotRobotsTxt extends Schema.TaggedError<NotRobotsTxt>()(tag("NotRobotsTxt"), {}) {}

/** The page has a declared content type that is not HTML or XML. */
export class NotHtml extends Schema.TaggedError<NotHtml>()(tag("NotHtml"), {}) {}

/** The llms.txt fields have no site name. */
export class NameRequired extends Schema.TaggedError<NameRequired>()(tag("NameRequired"), {}) {}
