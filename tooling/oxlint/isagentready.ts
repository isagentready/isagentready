import { definePlugin, defineRule } from "vite-plus/lint/plugins";

/**
 * Errors are values. A failure is a `Schema.TaggedError` in the error channel
 * of an Effect, not an exception. Oxlint has no `no-restricted-syntax`, so
 * this plugin bans the statement kinds.
 */
const noThrow = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow `throw`. Fail with a `Schema.TaggedError`." },
  },
  create: (context) => ({
    ThrowStatement: (node) => {
      context.report({
        node,
        message: "Do not throw. Fail with a Schema.TaggedError in the error channel.",
      });
    },
  }),
});

const noTryCatch = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow `try` statements. Use `Effect.try` or `Effect.tryPromise`." },
  },
  create: (context) => ({
    TryStatement: (node) => {
      context.report({
        node,
        message: "Do not use try. Use Effect.try or Effect.tryPromise with a typed error.",
      });
    },
  }),
});

const ANNOTATE_LOGS_NAMES = new Set(["annotateLogs", "annotateLogsScoped"]);

const identifierName = (node: {
  readonly type: string;
  readonly name?: unknown;
}): string | undefined =>
  node.type === "Identifier" && typeof node.name === "string" ? node.name : undefined;

const calleeName = (callee: {
  readonly type: string;
  readonly name?: unknown;
  readonly computed?: boolean;
  readonly property?: { readonly type: string; readonly name?: unknown };
}): string | undefined => {
  if (callee.type === "Identifier") {
    return identifierName(callee);
  }
  if (callee.type === "MemberExpression" && !callee.computed && callee.property) {
    return identifierName(callee.property);
  }
  return undefined;
};

const isRawCauseKey = (prop: {
  readonly type: string;
  readonly computed?: boolean;
  readonly key?: { readonly type: string; readonly name?: unknown; readonly value?: unknown };
}): boolean => {
  if (prop.type !== "Property" || !prop.key) {
    return false;
  }
  if (!prop.computed && identifierName(prop.key) === "cause") {
    return true;
  }
  return prop.key.type === "Literal" && prop.key.value === "cause";
};

const findRawCauseProps = <
  P extends {
    readonly type: string;
    readonly computed?: boolean;
    readonly key?: { readonly type: string; readonly name?: unknown; readonly value?: unknown };
  },
>(
  properties: ReadonlyArray<P>,
): ReadonlyArray<P> => {
  const matches: Array<P> = [];
  for (const prop of properties) {
    if (isRawCauseKey(prop)) {
      matches.push(prop);
    }
  }
  return matches;
};

const rawCauseKeyArg = <T extends { readonly type: string; readonly value?: unknown }>(
  args: ReadonlyArray<T>,
): T | undefined => {
  const keyArg = args.length === 2 ? args[0] : args.length === 3 ? args[1] : undefined;
  return keyArg?.type === "Literal" && keyArg.value === "cause" ? keyArg : undefined;
};

const RAW_CAUSE_MESSAGE =
  "Do not pass a raw `cause` to annotateLogs. Spread `causeLogFields(cause)` instead.";

const noRawCauseLog = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow raw `cause` fields in `Effect.annotateLogs`. Spread `causeLogFields(cause)` instead.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const name = calleeName(node.callee);
      if (!name || !ANNOTATE_LOGS_NAMES.has(name)) {
        return;
      }
      const keyArg = rawCauseKeyArg(node.arguments);
      if (keyArg) {
        context.report({ node: keyArg, message: RAW_CAUSE_MESSAGE });
      }
      for (const arg of node.arguments) {
        if (arg.type !== "ObjectExpression") {
          continue;
        }
        for (const prop of findRawCauseProps(arg.properties)) {
          context.report({ node: prop, message: RAW_CAUSE_MESSAGE });
        }
      }
    },
  }),
});

const EQUALITY_OPERATORS = new Set(["===", "!==", "==", "!="]);
const VERSION_EQUALITY_IDENTIFIERS = new Set(["methodology202701"]);
const VERSION_EQUALITY_LITERALS = new Set(["2027-01"]);

const isVersionOperand = (node: {
  readonly type: string;
  readonly name?: unknown;
  readonly value?: unknown;
}): boolean => {
  const name = identifierName(node);
  if (name !== undefined && VERSION_EQUALITY_IDENTIFIERS.has(name)) {
    return true;
  }
  return (
    node.type === "Literal" &&
    typeof node.value === "string" &&
    VERSION_EQUALITY_LITERALS.has(node.value)
  );
};

const VERSION_EQUALITY_MESSAGE =
  "Do not compare against a methodology version with equality. Use @isagentready/scanner/version-generation instead.";

const noVersionEquality = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow equality comparisons against methodology version identifiers or literals. Use `@isagentready/scanner/version-generation` instead.",
    },
  },
  create: (context) => ({
    BinaryExpression: (node) => {
      if (!EQUALITY_OPERATORS.has(node.operator)) {
        return;
      }
      if (isVersionOperand(node.left) || isVersionOperand(node.right)) {
        context.report({ node, message: VERSION_EQUALITY_MESSAGE });
      }
    },
  }),
});

export default definePlugin({
  meta: { name: "isagentready" },
  rules: {
    "no-throw": noThrow,
    "no-try-catch": noTryCatch,
    "no-raw-cause-log": noRawCauseLog,
    "no-version-equality": noVersionEquality,
  },
});
