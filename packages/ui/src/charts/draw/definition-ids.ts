/**
 * Plain IDs for the SVG definitions of one chart draw: the gradients, filters, masks and clip
 * paths. The element ID can hold a character that an unquoted `url()` does not accept, such as
 * `(`. Two charts without an ID would share one definition. So each draw takes its own plain IDs.
 * A series key or a segment label can hold any character too, so a renderer names a definition of
 * a series or a segment by its index.
 */

let drawCount = 0;

/**
 * True for a document or a shadow root. The check reads the method, not the class: a chart in an
 * iframe has the classes of the iframe window.
 */
const holdsIds = (node: Node): node is Node & NonElementParentNode => "getElementById" in node;

/**
 * Names the definitions of one draw. `kind` starts each ID, for example `bar-chart`. `names` lists
 * each name that the draw uses. The IDs skip each ID that an element in the root of the chart
 * already has: the document, or the shadow root of the chart. Returns the ID of a name.
 */
export const definitionIds = (
  element: Element,
  kind: string,
  names: ReadonlyArray<string>,
): ((name: string) => string) => {
  const root = element.getRootNode();
  const scope = holdsIds(root) ? root : element.ownerDocument;
  const idsOf =
    (count: number) =>
    (name: string): string =>
      `${kind}-${count}-${name}`;
  const free = (count: number): boolean =>
    names.every((name) => scope.getElementById(idsOf(count)(name)) === null);
  drawCount += 1;
  while (!free(drawCount)) {
    drawCount += 1;
  }
  return idsOf(drawCount);
};

/** The `url()` value that names a definition with a plain ID. */
export const definitionUrl = (id: string): string => `url(#${id})`;
