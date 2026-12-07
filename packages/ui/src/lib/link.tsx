import { createContext, useContext, type ComponentPropsWithoutRef, type ReactElement } from "react";

export type LinkProps = ComponentPropsWithoutRef<"a"> & { readonly href: string };

/** Renders one link. The application gives a function that returns its router link. */
export type RenderLink = (props: LinkProps) => ReactElement;

const renderPlainLink: RenderLink = (props) => <a {...props} />;

const LinkContext = createContext<RenderLink>(renderPlainLink);

/**
 * Sets the link renderer of the design system. The application provides its router link,
 * so a link navigates on the client. Without a provider, a link is a plain `<a>`.
 */
export const LinkProvider = LinkContext.Provider;

/** The link of the design system. It uses the renderer of the nearest `LinkProvider`. */
export const Link = (props: LinkProps): ReactElement => useContext(LinkContext)(props);
