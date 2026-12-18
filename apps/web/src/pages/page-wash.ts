/**
 * The light color wash at the top of an inner page: two glows on the page color. It starts behind
 * the floating navigation, so it must be the first element of the page. The wash fades at the
 * bottom, so a short header shows no edge. A phone shows the plain page color.
 */
export const PAGE_WASH = [
  "relative isolate -mt-[var(--app-header-height)] w-full pt-[var(--app-header-height)]",
  "max-sm:before:hidden before:absolute before:inset-0 before:-z-10 before:[mask-image:linear-gradient(#000_60%,transparent)]",
  "before:[background-image:radial-gradient(circle_farthest-corner_at_10%_0%_in_oklab,#37b9b42e_0%,#00000000_34%),radial-gradient(circle_farthest-corner_at_90%_4%_in_oklab,#fdcd502e_0%,#00000000_34%)]",
].join(" ");
