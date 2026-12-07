import type { ReactElement, ReactNode } from "react";

export type ListItem = { readonly title: string; readonly content: ReactNode };

/** A data list of titles with their content. */
export const List = ({ items }: { readonly items: ReadonlyArray<ListItem> }): ReactElement => (
  <ul className="list">
    {items.map((item, index) => (
      <li key={`${index}-${item.title}`} className="list-row">
        <div className="list-col-grow">
          <div className="font-bold">{item.title}</div>
          <div>{item.content}</div>
        </div>
      </li>
    ))}
  </ul>
);
