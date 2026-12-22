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

/** Shows the address under the button, for a host that cannot open the link. */
export const showAddress = (link: HTMLAnchorElement): void => {
  const actions = link.closest(".actions");
  if (actions !== null && actions.nextElementSibling?.classList.contains("link-text") !== true) {
    actions.insertAdjacentElement("afterend", el("p", "link-text", link.href));
  }
};
