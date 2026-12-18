import type { RankingsView } from "@isagentready/rankings-page/model";
import { normalizeSearch } from "@isagentready/rankings-page/params";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  type FormView,
  parseSortChoice,
  sameFilters,
  sortChoice,
  sortChoiceValue,
} from "../rankings-sort.ts";
import { formFilter } from "../rankings-table.ts";
import { FORM_ID, pathForIndustry, RESULTS_ID, SEARCH_ID } from "./view-path.ts";

const SEARCH_DELAY_MS = 300;

/** A text field of the form data, or "". */
const formText = (data: FormData, key: string): string => {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
};

const selectedIndustry = (raw: string, view: RankingsView): string | null => {
  if (raw === "" || raw === "all") {
    return null;
  }
  return view.industries.find((item) => item.slug === raw)?.slug ?? view.industry?.slug ?? null;
};

const selectedGrade = (raw: string): string | null => (raw === "" || raw === "all" ? null : raw);

/** The parameters and industry that the filter form gives: a filter change goes to page 1. */
const formState = (data: FormData, view: RankingsView): FormView => ({
  industry: selectedIndustry(formText(data, "industry"), view),
  params: formFilter(view.params, {
    search: normalizeSearch(formText(data, "search")),
    grade: selectedGrade(formText(data, "grade")),
    sort: parseSortChoice(formText(data, "sort")) ?? sortChoice(view.params),
  }),
});

/** A control of the filter form, by name. */
const control = (name: string): HTMLInputElement | HTMLSelectElement | null => {
  const element = document.getElementById(FORM_ID)?.querySelector(`[name="${name}"]`);
  return element instanceof HTMLInputElement || element instanceof HTMLSelectElement
    ? element
    : null;
};

const setControl = (name: string, value: string): void => {
  const element = control(name);
  if (element !== null) {
    element.value = value;
  }
};

/**
 * The client part of the filter form: apply a select at once and a search after a pause,
 * without a new page load. Without JavaScript, the submit button sends the form.
 *
 * The controls are uncontrolled, so React keeps the values that the visitor chose. Three rules
 * keep the form and the shown list equal:
 * - After each resolved navigation, the controls show the parameters of the shown view. The
 *   sync does not wait for a change of the parameters: when the back button overtakes a select
 *   change, the router shows the same view again, and the select must leave the value of the
 *   cancelled change.
 * - The search field keeps its text while a search waits for its pause: the visitor still types.
 * - Before the hydration, a change has no handler. The first effect applies a choice that the
 *   visitor made in that time. It replaces the history entry, because the browser can also
 *   restore a form value on a reload.
 */
export const useFilterForm = (
  locale: string,
  view: RankingsView,
): {
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly submitNow: (form: HTMLFormElement | null) => void;
  readonly submitLater: (form: HTMLFormElement | null) => void;
} => {
  const navigate = useNavigate();
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A select change is a step in the history, as a LiveView patch was. The search replaces the
  // entry while the visitor types, so the history holds no entry per pause.
  const go = (form: HTMLFormElement | null, replace: boolean): void => {
    if (form !== null) {
      const next = formState(new FormData(form), view);
      void navigate({
        href: pathForIndustry(locale, next.industry, next.params, view.defaultCategory),
        replace,
      });
    }
  };
  const stop = (): void => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => {
    // Cancel the search before the router restores the controls for this entry.
    const unsubscribe = router.history.subscribe(({ action }) => {
      if (action.type === "BACK" || action.type === "FORWARD" || action.type === "GO") {
        stop();
      }
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [router]);
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current) {
      return;
    }
    checked.current = true;
    const form = document.getElementById(FORM_ID);
    if (
      form instanceof HTMLFormElement &&
      !sameFilters(formState(new FormData(form), view), {
        industry: view.industry?.slug ?? null,
        params: view.params,
      })
    ) {
      go(form, true);
    }
  });
  const [resolved, setResolved] = useState(0);
  useEffect(
    () => router.subscribe("onResolved", () => setResolved((count) => count + 1)),
    [router],
  );
  // The count of the last sync. The mount needs no sync: the controls start at the view.
  const synced = useRef(resolved);
  const { search, grade } = view.params;
  const sort = sortChoiceValue(sortChoice(view.params));
  const industrySlug = view.industry?.slug ?? "all";
  useEffect(() => {
    if (synced.current === resolved) {
      return;
    }
    synced.current = resolved;
    if (timer.current === undefined) {
      setControl("search", search);
    }
    setControl("industry", industrySlug);
    setControl("grade", grade ?? "all");
    setControl("sort", sort);
  }, [resolved, industrySlug, search, grade, sort]);
  return {
    onSubmit: (event) => {
      event.preventDefault();
      stop();
      go(event.currentTarget, false);
    },
    submitNow: (form) => {
      stop();
      go(form, false);
    },
    submitLater: (form) => {
      stop();
      timer.current = setTimeout(() => {
        timer.current = undefined;
        go(form, true);
      }, SEARCH_DELAY_MS);
    },
  };
};

/**
 * After a client navigation to another view, the focus moves to the results, so the visitor
 * hears the new list. A change in the filter form keeps the focus in the form (WCAG 3.2.2): the
 * visitor can go on with the next control.
 */
export const useResultsFocus = (): void => {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  // The query of the last view. An effect that runs again for the same query (the first render,
  // or the second run of React in strict mode) moves no focus.
  const shown = useRef(search);
  useEffect(() => {
    if (shown.current === search) {
      return;
    }
    shown.current = search;
    if (document.getElementById(FORM_ID)?.contains(document.activeElement) !== true) {
      document.getElementById(RESULTS_ID)?.focus();
    }
  }, [search]);
};

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, select, textarea"));

/** The `/` key moves the focus to the search field, as the hint in the field says. */
export const useSearchKey = (): void => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const modified = event.ctrlKey || event.metaKey || event.altKey;
      if (event.key === "/" && !modified && !isTyping(event.target)) {
        event.preventDefault();
        document.getElementById(SEARCH_ID)?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
};
