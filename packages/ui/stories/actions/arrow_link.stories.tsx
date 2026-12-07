import type { ReactElement } from "react";
import { ArrowLink } from "../../src/atoms/arrow-link.tsx";
import { group } from "../support.tsx";

export default {
  title: "Actions/Arrow Link",
  component: ArrowLink,
  parameters: {
    docs: {
      description: {
        component:
          "Circular arrow navigation affordance. 3 variants, 3 sizes, renders as link or span.",
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <>
    <ArrowLink id="arrow-link-variants-default" href="/" />
    <ArrowLink id="arrow-link-variants-ghost" href="/" variant="ghost" />
    <ArrowLink id="arrow-link-variants-primary" href="/" variant="primary" />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <ArrowLink id="arrow-link-sizes-small" href="/" size="sm" />
    <ArrowLink id="arrow-link-sizes-medium" href="/" size="md" />
    <ArrowLink id="arrow-link-sizes-large" href="/" size="lg" />
  </>
));

export const AsSpan = group(2, (): ReactElement => (
  <>
    <ArrowLink id="arrow-link-single-as-span" />
  </>
));

export const AsLink = group(3, (): ReactElement => (
  <>
    <ArrowLink id="arrow-link-single-as-link" href="/" size="lg" variant="primary" />
  </>
));
