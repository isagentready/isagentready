import type { CompositionCategory } from "@isagentready/rankings-page/compare-model";

type HeadlineCategory = CompositionCategory["id"];

type CategoryTone = { readonly bar: string; readonly pill: string };

/** The color of each headline category. The pill widths align the links of both sites. */
export const categoryTones: Readonly<Record<HeadlineCategory, CategoryTone>> = {
  access_discovery: {
    bar: "bg-cat-discovery",
    pill: "border-cat-discovery/35 text-cat-discovery lg:min-w-[150px]",
  },
  readable_content: {
    bar: "bg-cat-semantics",
    pill: "border-cat-semantics/35 text-cat-semantics lg:min-w-[150px]",
  },
  interaction: {
    bar: "bg-cat-interaction",
    pill: "border-cat-interaction/35 text-cat-interaction lg:min-w-[118px]",
  },
  agent_interfaces: {
    bar: "bg-cat-protocols",
    pill: "border-cat-protocols/35 text-cat-protocols lg:min-w-[196px]",
  },
};

const isHeadlineCategory = (id: string): id is HeadlineCategory => Object.hasOwn(categoryTones, id);

/** The bar color of a category. A category of an earlier methodology has the primary color. */
export const categoryBar = (id: string): string =>
  isHeadlineCategory(id) ? categoryTones[id].bar : "bg-primary";
