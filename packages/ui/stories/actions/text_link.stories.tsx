import type { ReactElement } from "react";
import { TextLink } from "../../src/atoms/text-link.tsx";
import { group } from "../support.tsx";

export default {
  title: "Actions/Text Link",
  component: TextLink,
  parameters: {
    docs: {
      description: {
        component:
          "Styled inline text link with optional icons. 3 variants, 3 sizes, hover underline.",
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <>
    <TextLink id="text-link-variants-default" href="/">
      Learn more
    </TextLink>
    <TextLink id="text-link-variants-primary" href="/" variant="primary">
      View results
    </TextLink>
    <TextLink id="text-link-variants-muted" href="/" variant="muted">
      Need help?
    </TextLink>
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <TextLink id="text-link-sizes-small" href="/" size="sm">
      Small link
    </TextLink>
    <TextLink id="text-link-sizes-medium" href="/" size="md">
      Medium link
    </TextLink>
    <TextLink id="text-link-sizes-large" href="/" size="lg">
      Large link
    </TextLink>
  </>
));

export const WithIcons = group(2, (): ReactElement => (
  <>
    <TextLink
      id="text-link-with-icons-trailing-arrow"
      href="/"
      trailingIcon="ph-arrow-right"
      variant="primary"
    >
      Get started
    </TextLink>
    <TextLink id="text-link-with-icons-leading-globe" icon="ph-globe" href="/">
      Visit website
    </TextLink>
    <TextLink
      id="text-link-with-icons-external"
      href="https://example.com"
      trailingIcon="ph-arrow-up-right"
    >
      Open in new tab
    </TextLink>
    <TextLink id="text-link-with-icons-back" icon="ph-arrow-left" href="/" variant="muted">
      Go back
    </TextLink>
  </>
));

export const DesignShowcase = group(3, (): ReactElement => (
  <>
    <TextLink
      id="text-link-design-showcase-view-all"
      href="/rankings"
      trailingIcon="ph-arrow-right"
      variant="primary"
    >
      View all rankings
    </TextLink>
    <TextLink
      id="text-link-design-showcase-docs"
      icon="ph-book-open"
      href="/docs"
      size="sm"
      variant="muted"
    >
      Documentation
    </TextLink>
    <TextLink
      id="text-link-design-showcase-rescan"
      icon="ph-arrows-clockwise"
      href="/scan"
      variant="primary"
    >
      Scan again
    </TextLink>
  </>
));
