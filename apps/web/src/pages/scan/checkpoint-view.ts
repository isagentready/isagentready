/** The filters on the checkpoints of a report, and the links that open one of its sections. */
import { useEffect, useEffectEvent, useState } from "react";
import { openAround } from "../fragment-details.ts";
import type { CheckpointView, ClearedFilter, StatusFilter } from "./report-checkpoints.tsx";
import type { ReportResults } from "./report-copy.ts";
import { allCheckpoints } from "./report-figures.ts";

/**
 * Opens the section with the id, scrolls to it and moves the focus to its
 * summary. The URL fragment names the section. A second visit to the same
 * fragment works too, because the page does not wait for `hashchange`.
 */
const showSection = (id: string): void => {
  const section = document.getElementById(id);
  if (section === null) return;
  openAround(section);
  if (window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
  section.scrollIntoView({ block: "start" });
  section.querySelector("summary")?.focus({ preventScroll: true });
};

/** The checkpoint that the URL fragment names, when the result filter hides it. */
const hiddenCheckpoint = (
  report: Pick<ReportResults, "categories">,
  status: StatusFilter,
): ClearedFilter | null => {
  const id = window.location.hash.slice(1);
  if (status === "all" || !id.startsWith("cp-") || document.getElementById(id) !== null) {
    return null;
  }
  const checkpoint = allCheckpoints(report).find((item) => `cp-${item.checkpoint_id}` === id);
  return checkpoint === undefined ? null : { checkpoint: checkpoint.checkpoint_id, filter: status };
};

/** The filters on the checkpoints. A link to a hidden checkpoint clears the result filter. */
export const useCheckpointView = (
  report: Pick<ReportResults, "categories">,
  lens: string | null,
  onLens: (lens: string | null) => void,
): CheckpointView => {
  const [filter, setFilter] = useState<{
    readonly status: StatusFilter;
    readonly cleared: ClearedFilter | null;
  }>({ status: "all", cleared: null });
  const openFragment = useEffectEvent((): void => {
    const cleared = hiddenCheckpoint(report, filter.status);
    if (cleared !== null) {
      setFilter({ status: "all", cleared });
      window.setTimeout(() => showSection(`cp-${cleared.checkpoint}`), 0);
      return;
    }
    const id = window.location.hash.slice(1);
    openAround(id === "" ? null : document.getElementById(id));
  });
  useEffect(() => {
    const open = (): void => openFragment();
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return {
    lens,
    onLens,
    status: filter.status,
    onStatus: (status) => setFilter({ status, cleared: null }),
    cleared: filter.cleared,
  };
};

/**
 * Follows the link of a category tile. When a filter hides the category, the page removes the
 * filters and moves to the category after the sections render again.
 */
export const followCategory =
  (view: CheckpointView) =>
  (href: string): boolean => {
    const id = href.slice(1);
    if (document.getElementById(id) !== null) {
      showSection(id);
      return true;
    }
    if (view.lens === null && view.status === "all") return false;
    view.onLens(null);
    view.onStatus("all");
    window.setTimeout(() => showSection(id), 0);
    return true;
  };
