/** Small DOM helpers. Each text goes in as `textContent`, never as HTML. */

/** Adds each child. `append` with more than one node conflicts with the Workers types. */
export const add = (parent: Element, ...children: ReadonlyArray<Element>): void => {
  for (const child of children) {
    parent.appendChild(child);
  }
};

export const el = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className = "",
  text = "",
): HTMLElementTagNameMap[Tag] => {
  const node = document.createElement(tag);
  if (className !== "") {
    node.className = className;
  }
  node.textContent = text;
  return node;
};
