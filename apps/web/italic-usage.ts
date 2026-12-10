/**
 * Finds out whether an MDX post can render italic text. The blog post page preloads the italic
 * body font only for such a post.
 *
 * The check reads the MDX syntax tree and the JavaScript syntax tree of each export, import and
 * expression. It does not run the post.
 */
import { createProcessor } from "@mdx-js/mdx";
import remarkFrontmatter from "remark-frontmatter";

const italicNames: ReadonlySet<unknown> = new Set(["em", "i"]);

/** The value of a field of an object, or undefined when the value is not an object. */
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

/** The items of an array field, or no items when the field is not an array. */
const items = (value: unknown, key: string): ReadonlyArray<unknown> => {
  const list = field(value, key);
  return Array.isArray(list) ? list : [];
};

/**
 * A value that an expression can have. An `import` value comes from another module, which the
 * check does not read.
 */
type Value =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "object"; readonly fields: ReadonlyMap<string, Values> }
  | { readonly kind: "array"; readonly items: ReadonlyArray<Values>; readonly exact: boolean }
  | { readonly kind: "import" };

/** All values that an expression can have. No values means that the check knows no value. */
type Values = ReadonlyArray<Value>;

/**
 * Where the value of a binding comes from: an initializer, one member of another source (for a
 * destructured binding), the items of an iterable source (for an array pattern), the rest of a
 * source (for a rest element), another source or a default value, an import, or no known value (a
 * parameter, a `let` or `var` binding, a function or a class).
 */
type Source =
  | { readonly kind: "init"; readonly expression: unknown }
  | { readonly kind: "member"; readonly from: Source; readonly key: string | null }
  | { readonly kind: "iterate"; readonly from: Source }
  | { readonly kind: "arrayRest"; readonly from: Source; readonly start: number }
  | {
      readonly kind: "objectRest";
      readonly from: Source;
      readonly omit: ReadonlyArray<string>;
    }
  | { readonly kind: "default"; readonly from: Source; readonly expression: unknown }
  | { readonly kind: "import" }
  | { readonly kind: "unknown" };

const unknownSource: Source = { kind: "unknown" };

type Binding = { readonly source: Source; readonly scope: Scope };

type Scope = { readonly bindings: Map<string, Binding>; readonly parent: Scope | null };

/** A name and its source for each identifier in a binding pattern, such as `[Tag]` or `{ a: Tag }`. */
const patternBindings = (
  pattern: unknown,
  source: Source,
): ReadonlyArray<{ readonly name: string; readonly source: Source }> => {
  switch (field(pattern, "type")) {
    case "Identifier": {
      const name = field(pattern, "name");
      return typeof name === "string" ? [{ name, source }] : [];
    }
    case "ArrayPattern": {
      const iterated: Source = { kind: "iterate", from: source };
      return items(pattern, "elements").flatMap((element, index) =>
        field(element, "type") === "RestElement"
          ? patternBindings(field(element, "argument"), {
              kind: "arrayRest",
              from: iterated,
              start: index,
            })
          : patternBindings(element, { kind: "member", from: iterated, key: String(index) }),
      );
    }
    case "ObjectPattern": {
      const properties = items(pattern, "properties").filter(
        (property) => field(property, "type") === "Property",
      );
      return items(pattern, "properties").flatMap((property) =>
        field(property, "type") === "Property"
          ? patternBindings(field(property, "value"), {
              kind: "member",
              from: source,
              key: propertyKey(property),
            })
          : patternBindings(field(property, "argument"), {
              kind: "objectRest",
              from: source,
              omit: properties.flatMap((property) => {
                const key = propertyKey(property);
                return key === null ? [] : [key];
              }),
            }),
      );
    }
    case "AssignmentPattern":
      return patternBindings(field(pattern, "left"), {
        kind: "default",
        from: source,
        expression: field(pattern, "right"),
      });
    case "RestElement":
      return patternBindings(field(pattern, "argument"), unknownSource);
    default:
      return [];
  }
};

/** The text of a string literal or of a template literal without expressions, for example `` `em` ``. */
const stringOf = (node: unknown): string | null => {
  const type = field(node, "type");
  const value =
    type === "Literal"
      ? field(node, "value")
      : type === "TemplateLiteral" && items(node, "quasis").length === 1
        ? field(field(items(node, "quasis")[0], "value"), "cooked")
        : null;
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
};

/**
 * The key of an object property or member expression, or null for a computed key that is not a
 * literal. The evaluator reads the value of such a key where the scope is known.
 */
const propertyKey = (node: unknown): string | null => {
  const key = field(node, "key") ?? field(node, "property");
  const name = field(key, "name");
  return field(node, "computed") !== true && typeof name === "string" ? name : stringOf(key);
};

const functionTypes: ReadonlySet<unknown> = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

/** The node types that end the reach of a `var` declaration. */
const varScopeTypes: ReadonlySet<unknown> = new Set([...functionTypes, "StaticBlock"]);

/**
 * The names of the `var` declarations in statements. A `var` binding belongs to the nearest
 * function body, class static block or program, also when it is in a nested block. Its value can
 * change, so it has no known value.
 */
const varNames = (node: unknown): ReadonlyArray<string> => {
  if (Array.isArray(node)) {
    return node.flatMap(varNames);
  }
  if (typeof node !== "object" || node === null || varScopeTypes.has(field(node, "type"))) {
    return [];
  }
  const own =
    field(node, "type") === "VariableDeclaration" && field(node, "kind") === "var"
      ? items(node, "declarations").flatMap((declarator) =>
          patternBindings(field(declarator, "id"), unknownSource).map((binding) => binding.name),
        )
      : [];
  return [...own, ...Object.values(node).flatMap(varNames)];
};

/**
 * The bindings that a statement adds to its block. A `const` binding keeps its initializer. A
 * `let` binding can change before an element renders, so it has no known value.
 */
const statementBindings = (
  statement: unknown,
): ReadonlyArray<{ readonly name: string; readonly source: Source }> => {
  const type = field(statement, "type");
  if (type === "ExportNamedDeclaration" || type === "ExportDefaultDeclaration") {
    return statementBindings(field(statement, "declaration"));
  }
  if (type === "ImportDeclaration") {
    return items(statement, "specifiers").flatMap((specifier) =>
      patternBindings(field(specifier, "local"), { kind: "import" }),
    );
  }
  if (type === "FunctionDeclaration" || type === "ClassDeclaration") {
    return patternBindings(field(statement, "id"), unknownSource);
  }
  const kind = field(statement, "kind");
  return type === "VariableDeclaration" && kind !== "var"
    ? items(statement, "declarations").flatMap((declarator) => {
        const init = field(declarator, "init");
        return patternBindings(
          field(declarator, "id"),
          kind === "const" && init !== null && init !== undefined
            ? { kind: "init", expression: init }
            : unknownSource,
        );
      })
    : [];
};

type Entries = ReadonlyArray<{ readonly name: string; readonly source: Source }>;

/** A new scope with the given bindings. Each binding evaluates its source in this scope. */
const scopeWith = (parent: Scope | null, entries: Entries): Scope => {
  const scope: Scope = { bindings: new Map(), parent };
  entries.forEach(({ name, source }) => scope.bindings.set(name, { source, scope }));
  return scope;
};

/**
 * The bindings of the own name and the parameters of a function. The `var` declarations belong to
 * the body block, so a parameter default does not see them.
 */
const functionEntries = (node: unknown): Entries => [
  ...(field(node, "type") === "FunctionExpression"
    ? patternBindings(field(node, "id"), unknownSource)
    : []),
  ...items(node, "params").flatMap((param) => patternBindings(param, unknownSource)),
];

/**
 * The bindings of a block. A block also gets the `var` names of the statements in it. For the
 * body of a function or a static block, those are the `var` bindings of that function or block.
 * For a nested block, they repeat bindings of the enclosing body with the same unknown value.
 */
const blockEntries = (node: unknown): Entries => [
  ...items(node, "body").flatMap(statementBindings),
  ...varNames(items(node, "body")).map((name) => ({ name, source: unknownSource })),
];
const ownNameEntries =
  (key: string) =>
  (node: unknown): Entries =>
    patternBindings(field(node, key), unknownSource);
const loopEntries =
  (key: string) =>
  (node: unknown): Entries =>
    statementBindings(field(node, key));

/**
 * The bindings that each node type adds for its children. Another node type adds no scope. The
 * scope of a switch statement covers only its cases, not the discriminant.
 */
const scopeReaders: ReadonlyMap<unknown, (node: unknown) => Entries> = new Map<
  unknown,
  (node: unknown) => Entries
>([
  ["FunctionDeclaration", functionEntries],
  ["FunctionExpression", functionEntries],
  ["ArrowFunctionExpression", functionEntries],
  ["BlockStatement", blockEntries],
  ["StaticBlock", blockEntries],
  [
    "SwitchStatement",
    (node) =>
      items(node, "cases").flatMap((switchCase) =>
        items(switchCase, "consequent").flatMap(statementBindings),
      ),
  ],
  ["ForStatement", loopEntries("init")],
  ["ForInStatement", loopEntries("left")],
  ["ForOfStatement", loopEntries("left")],
  ["CatchClause", ownNameEntries("param")],
  ["ClassExpression", ownNameEntries("id")],
]);

/** The one field of a node that its scope covers. Another node type covers each field. */
const scopeFields: ReadonlyMap<unknown, string> = new Map([["SwitchStatement", "cases"]]);

/**
 * The module scope of a post. MDX puts each `export` and `import` of a post into one module, and
 * the post body renders in that module.
 */
const moduleScope = (programs: ReadonlyArray<unknown>): Scope =>
  scopeWith(null, [
    ...programs.flatMap((program) => items(program, "body")).flatMap(statementBindings),
    ...varNames(programs).map((name) => ({ name, source: unknownSource })),
  ]);

/** Each estree program in the MDX syntax tree. */
const programsOf = (node: unknown): ReadonlyArray<unknown> => {
  if (Array.isArray(node)) {
    return node.flatMap(programsOf);
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  return field(node, "type") === "Program" ? [node] : Object.values(node).flatMap(programsOf);
};

/** True for an array index: an integer below 2^32 - 1, written without leading zeros. */
const isIndex = (key: string): boolean =>
  /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 4_294_967_295;

/**
 * The values of one item of an array. A key that is not an index, such as `"00"` or `"length"`,
 * gives no item. A computed key without a known value can be each item. An array with a spread
 * element has no exact positions, so each item can be at each index.
 */
const arrayMember = (
  value: { readonly items: ReadonlyArray<Values>; readonly exact: boolean },
  key: string | null,
): Values => {
  if (key !== null && !isIndex(key)) {
    return [];
  }
  return key !== null && value.exact ? (value.items[Number(key)] ?? []) : value.items.flat();
};

/**
 * The characters of a string as array items. An index reads one UTF-16 code unit, as `"ai"[1]`
 * does in JavaScript.
 */
const stringItems = (text: string): ReadonlyArray<Values> =>
  Array.from({ length: text.length }, (_, index) => [
    { kind: "string", value: text.charAt(index) },
  ]);

/**
 * The characters of a string that a member access can read. A known index reads one character,
 * so a long string does not become an array.
 */
const stringMember = (text: string, key: string | null): Values => {
  if (key === null) {
    return stringItems(text).flat();
  }
  return isIndex(key) && Number(key) < text.length
    ? [{ kind: "string", value: text.charAt(Number(key)) }]
    : [];
};

/**
 * The values of one member of a value. A null key stands for a computed key without a known
 * value, which can be each member. A member of an import counts as an import.
 */
const memberOf = (value: Value, key: string | null): Values => {
  switch (value.kind) {
    case "import":
      return [value];
    case "object":
      return key === null ? [...value.fields.values()].flat() : (value.fields.get(key) ?? []);
    case "array":
      return arrayMember(value, key);
    case "string":
      return stringMember(value.value, key);
  }
};

/**
 * The value as an array of the items that iteration gives, as for an array pattern or a spread.
 * A string gives its code points. An object can have its own iterator, so its indexed fields can
 * be the items, as for a member access.
 */
const iterated = (value: Value): Values => {
  switch (value.kind) {
    case "string":
      return [
        {
          kind: "array",
          exact: true,
          items: Array.from(value.value, (character) => [{ kind: "string", value: character }]),
        },
      ];
    case "array":
    case "import":
    case "object":
      return [value];
  }
};

/**
 * The array that a rest element gets from position `start` of an iterated value. When the
 * positions are not exact, each item can be in the rest. The iterator of an object is not known,
 * so each field can be in the rest.
 */
const arrayRestOf = (value: Value, start: number): Values => {
  switch (value.kind) {
    case "array":
      return [value.exact ? { ...value, items: value.items.slice(start) } : value];
    case "object":
      return [{ kind: "array", exact: false, items: [...value.fields.values()] }];
    case "import":
      return [value];
    case "string":
      return [];
  }
};

/** An object with the indexed items of an array as its fields. */
const indexFields = (list: ReadonlyArray<Values>): ReadonlyMap<string, Values> =>
  new Map(list.map((values, index) => [String(index), values]));

/**
 * The object that a rest element gets: the own fields of a value without the literal keys that
 * the pattern names. A computed key can have a value that the check does not know, so it removes
 * no field. An array with exact positions and a string give their indices as fields.
 */
const objectRestOf = (value: Value, omit: ReadonlyArray<string>): Values => {
  const rest = (fields: ReadonlyMap<string, Values>): Values => [
    { kind: "object", fields: new Map([...fields].filter(([key]) => !omit.includes(key))) },
  ];
  switch (value.kind) {
    case "object":
      return rest(value.fields);
    case "array":
      return value.exact ? rest(indexFields(value.items)) : [];
    case "string":
      return rest(indexFields(stringItems(value.value)));
    case "import":
      return [value];
  }
};

/** The nearest binding of a name. */
const resolve = (scope: Scope | null, name: string): Binding | null =>
  scope === null ? null : (scope.bindings.get(name) ?? resolve(scope.parent, name));

/** The key that makes two values the same: the text of a string, one import, or the object or array itself. */
const identity = (value: Value): unknown =>
  value.kind === "string" ? `string:${value.value}` : value.kind === "import" ? "import" : value;

/**
 * The values without repeats: one copy of each string, one import, and one copy of each object or
 * array. Without this step, aliases that join again double the list at each level.
 */
const distinct = (values: Values): Values => {
  const seen = new Set<unknown>();
  return values.filter((value) => {
    const key = identity(value);
    const fresh = !seen.has(key);
    seen.add(key);
    return fresh;
  });
};

/**
 * The fields that a spread can copy. When the spread can be one of several objects, each field
 * keeps the values of each object, because the check errs toward true.
 */
const spreadFields = (values: Values): ReadonlyMap<string, Values> => {
  const fields = new Map<string, Values>();
  values.forEach((value) => {
    if (value.kind === "object") {
      value.fields.forEach((items, key) =>
        fields.set(key, distinct([...(fields.get(key) ?? []), ...items])),
      );
    }
  });
  return fields;
};

/**
 * The values of expressions and bindings. Each binding is evaluated once. A binding that refers to
 * itself has no known value.
 */
const evaluator = (): {
  readonly expression: (node: unknown, scope: Scope) => Values;
  readonly binding: (binding: Binding | null) => Values;
  readonly member: (values: Values, key: string | null) => Values;
} => {
  const done = new Map<Binding, Values>();
  const active = new Set<Binding>();
  const copies = new Map<unknown, Map<string, Values>>();

  /**
   * One copy of a value for each kind of copy. Two bindings that copy the same value get the same
   * copy, so `distinct` removes the repeat when they join again.
   */
  const copyOf = (value: Value, kind: string, make: (value: Value) => Values): Values => {
    const key = identity(value);
    const known = copies.get(key) ?? new Map<string, Values>();
    copies.set(key, known);
    const cached = known.get(kind);
    if (cached !== undefined) {
      return cached;
    }
    const made = make(value);
    known.set(kind, made);
    return made;
  };

  const member = (values: Values, key: string | null): Values =>
    distinct(values.flatMap((value) => memberOf(value, key)));

  const objectFields = (node: unknown, scope: Scope): ReadonlyMap<string, Values> => {
    const fields = new Map<string, Values>();
    // A spread can be an object without the field, and a computed key can have a value that the
    // check does not know. So each field keeps its old values too, because the check errs toward
    // true.
    const add = (key: string, values: Values): void => {
      fields.set(key, distinct([...(fields.get(key) ?? []), ...values]));
    };
    items(node, "properties").forEach((property) => {
      if (field(property, "type") === "SpreadElement") {
        spreadFields(expression(field(property, "argument"), scope)).forEach((values, key) =>
          add(key, values),
        );
        return;
      }
      if (field(property, "kind") !== "init") {
        return;
      }
      const value = distinct(expression(field(property, "value"), scope));
      const key = propertyKey(property);
      if (key !== null) {
        fields.set(key, value);
        return;
      }
      expression(field(property, "key"), scope).forEach((candidate) => {
        if (candidate.kind === "string") {
          add(candidate.value, value);
        }
      });
    });
    return fields;
  };

  const arrayValue = (node: unknown, scope: Scope): Value => {
    const elements = items(node, "elements");
    const spread = elements.some((element) => field(element, "type") === "SpreadElement");
    return {
      kind: "array",
      exact: !spread,
      items: elements.map((element) =>
        field(element, "type") === "SpreadElement"
          ? member(expression(field(element, "argument"), scope).flatMap(iterated), null)
          : expression(element, scope),
      ),
    };
  };

  const branches =
    (first: string, second: string) =>
    (node: unknown, scope: Scope): Values => [
      ...expression(field(node, first), scope),
      ...expression(field(node, second), scope),
    ];
  const inner =
    (key: string) =>
    (node: unknown, scope: Scope): Values =>
      expression(field(node, key), scope);

  /**
   * The values of each expression type. Another type has no known value. Each branch of a
   * conditional or logical expression counts, because the check errs toward true.
   */
  const readers: ReadonlyMap<unknown, (node: unknown, scope: Scope) => Values> = new Map<
    unknown,
    (node: unknown, scope: Scope) => Values
  >([
    [
      "Identifier",
      (node, scope) => {
        const name = field(node, "name");
        return typeof name === "string" ? binding(resolve(scope, name)) : [];
      },
    ],
    ["ConditionalExpression", branches("consequent", "alternate")],
    ["LogicalExpression", branches("left", "right")],
    ["AssignmentExpression", inner("right")],
    ["ChainExpression", inner("expression")],
    ["SequenceExpression", (node, scope) => expression(items(node, "expressions").at(-1), scope)],
    [
      "MemberExpression",
      (node, scope) => member(expression(field(node, "object"), scope), propertyKey(node)),
    ],
    ["ObjectExpression", (node, scope) => [{ kind: "object", fields: objectFields(node, scope) }]],
    ["ArrayExpression", (node, scope) => [arrayValue(node, scope)]],
  ]);

  const expression = (node: unknown, scope: Scope): Values => {
    const text = stringOf(node);
    return text === null
      ? (readers.get(field(node, "type"))?.(node, scope) ?? [])
      : [{ kind: "string", value: text }];
  };

  const source = (from: Source, scope: Scope): Values => {
    switch (from.kind) {
      case "init":
        return expression(from.expression, scope);
      case "member":
        return member(source(from.from, scope), from.key);
      // Each copy below is made once for each source value.
      case "iterate":
        return distinct(source(from.from, scope)).flatMap((value) =>
          copyOf(value, "iterate", iterated),
        );
      case "arrayRest":
        return distinct(source(from.from, scope)).flatMap((value) =>
          copyOf(value, `arrayRest:${from.start}`, (item) => arrayRestOf(item, from.start)),
        );
      case "objectRest":
        return distinct(source(from.from, scope)).flatMap((value) =>
          copyOf(value, `objectRest:${JSON.stringify(from.omit)}`, (item) =>
            objectRestOf(item, from.omit),
          ),
        );
      case "default":
        // The default value counts also when the source has a value, because the check errs
        // toward true.
        return [...source(from.from, scope), ...expression(from.expression, scope)];
      case "import":
        return [{ kind: "import" }];
      case "unknown":
        return [];
    }
  };

  const binding = (target: Binding | null): Values => {
    if (target === null || active.has(target)) {
      return [];
    }
    const cached = done.get(target);
    if (cached !== undefined) {
      return cached;
    }
    active.add(target);
    const values = source(target.source, target.scope);
    active.delete(target);
    const unique = distinct(values);
    done.set(target, unique);
    return unique;
  };

  return { expression, binding, member };
};

/** True when one of the values is `"em"` or `"i"`, or comes from a module that the check does not read. */
const hasItalicValue = (values: Values): boolean =>
  values.some(
    (value) => value.kind === "import" || (value.kind === "string" && italicNames.has(value.value)),
  );

/**
 * The parts of a JSX element name, for example `["Tags", "Stress"]` for `<Tags.Stress>`, or null
 * for a namespaced name such as `svg:rect`.
 */
const jsxNameParts = (name: unknown): ReadonlyArray<string> | null => {
  if (typeof name === "string") {
    return name.includes(":") ? null : name.split(".");
  }
  switch (field(name, "type")) {
    case "JSXIdentifier": {
      const text = field(name, "name");
      return typeof text === "string" ? [text] : null;
    }
    case "JSXMemberExpression": {
      const object = jsxNameParts(field(name, "object"));
      const property = field(field(name, "property"), "name");
      return object === null || typeof property !== "string" ? null : [...object, property];
    }
    default:
      return null;
  }
};

/**
 * True when a JSX element name renders `em` or `i`. As in React, one name with a lowercase first
 * letter or a dash is an HTML element. Another name, or a member such as `Tags.Stress`, refers to
 * the nearest binding.
 */
const rendersItalic = (
  name: unknown,
  scope: Scope,
  values: ReturnType<typeof evaluator>,
): boolean => {
  const parts = jsxNameParts(name);
  const [first, ...rest] = parts ?? [];
  if (first === undefined) {
    return false;
  }
  if (rest.length === 0 && (/^[a-z]/.test(first) || first.includes("-"))) {
    return italicNames.has(first);
  }
  const resolved = rest.reduce<Values>(
    (current, key) => values.member(current, key),
    values.binding(resolve(scope, first)),
  );
  return hasItalicValue(resolved);
};

/** True for Markdown emphasis and for an MDX or JSX element that renders `em` or `i`. */
const isItalic = (node: object, scope: Scope, values: ReturnType<typeof evaluator>): boolean => {
  const type = field(node, "type");
  return (
    type === "emphasis" ||
    ((type === "mdxJsxTextElement" || type === "mdxJsxFlowElement") &&
      rendersItalic(field(node, "name"), scope, values)) ||
    (type === "JSXElement" &&
      rendersItalic(field(field(node, "openingElement"), "name"), scope, values))
  );
};

const mdxParser = createProcessor({ remarkPlugins: [remarkFrontmatter] });

/**
 * True when the body of a post can render italic text: Markdown emphasis, or an `<em>` or `<i>`
 * element, also through a constant such as `export const Tag = "em"`, a member such as
 * `<Tags.Stress>` or a destructured constant. An element name refers to its nearest binding, so a
 * callback parameter or a local constant hides a module constant.
 *
 * Front matter, code and string values do not count. JSX in an expression or an attribute counts,
 * also in a branch or a function that does not render, and Markdown emphasis counts also in a
 * component that drops its children. Each branch of a conditional value counts. An imported name
 * counts, because the check does not read other modules. Such an error adds one unused preload. A
 * missed preload causes a late font swap, so the check errs toward true.
 *
 * Some values stay unknown: a parameter, a `let` or `var` binding, and the return value of a call.
 * An element name with an unknown value does not count. The post body runs in a function with a
 * `props` parameter, so `props` in the body is unknown, also when the post exports `props`.
 */
export const usesItalic = (source: string): boolean => {
  const tree = mdxParser.parse(source);
  const module = moduleScope(programsOf(tree));
  const body = scopeWith(module, [{ name: "props", source: unknownSource }]);
  const values = evaluator();
  const visit = (node: unknown, scope: Scope): boolean => {
    if (Array.isArray(node)) {
      return node.some((child) => visit(child, scope));
    }
    if (typeof node !== "object" || node === null) {
      return false;
    }
    if (isItalic(node, scope, values)) {
      return true;
    }
    const type = field(node, "type");
    const reader = scopeReaders.get(type);
    const inner =
      type === "mdxjsEsm" ? module : reader === undefined ? scope : scopeWith(scope, reader(node));
    const covered = scopeFields.get(type);
    return Object.entries(node).some(([key, child]) =>
      visit(child, covered === undefined || covered === key ? inner : scope),
    );
  };
  return visit(tree, body);
};
