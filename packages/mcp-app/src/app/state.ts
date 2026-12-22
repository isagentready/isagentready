/**
 * The state of one instance of the app view. It is in memory only: the view
 * writes no storage and no cookie. Each function gives a new state.
 */
import type { Report, SiteResult } from "./report.ts";

/** The number of sites that Home lists. */
const SITE_LIMIT = 10;

type HomeScreen = {
  readonly kind: "home";
  readonly input: string;
  /** Whether the last address was refused. */
  readonly refused: boolean;
};

export type ReportScreen = {
  readonly kind: "report";
  readonly domain: string;
  readonly result: SiteResult | { readonly kind: "loading" };
};

export type Screen = HomeScreen | ReportScreen;

interface Entry {
  /** An answer of the host names its screen with this number. A later screen has another number. */
  readonly id: number;
  readonly screen: Screen;
}

interface Site {
  readonly domain: string;
  readonly score: Report["score"];
}

export interface AppState {
  /** The screens from Home to the current one. "Back" removes the last one. */
  readonly trail: ReadonlyArray<Entry>;
  readonly nextId: number;
  /** The sites with a report in this instance, the newest first. */
  readonly sites: ReadonlyArray<Site>;
}

const HOME: Entry = { id: 0, screen: { kind: "home", input: "", refused: false } };

export const initialState: AppState = { trail: [HOME], nextId: 1, sites: [] };

export const current = (state: AppState): Entry => state.trail.at(-1) ?? HOME;

export const canGoBack = (state: AppState): boolean => state.trail.length > 1;

export const goBack = (state: AppState): AppState =>
  canGoBack(state) ? { ...state, trail: state.trail.slice(0, -1) } : state;

export const open = (state: AppState, screen: Screen): AppState => ({
  ...state,
  trail: [...state.trail, { id: state.nextId, screen }],
  nextId: state.nextId + 1,
});

/** Puts another screen in the place of the current one. An answer for the old one then does nothing. */
export const replace = (state: AppState, screen: Screen): AppState =>
  open({ ...state, trail: state.trail.slice(0, -1) }, screen);

const withSite = (sites: AppState["sites"], report: Report): AppState["sites"] =>
  [
    { domain: report.domain, score: report.score },
    ...sites.filter((site) => site.domain !== report.domain),
  ].slice(0, SITE_LIMIT);

/** Gives the report screen `id` its result. A screen that is gone changes nothing. */
export const settle = (state: AppState, id: number, result: SiteResult): AppState => {
  if (!state.trail.some((entry) => entry.id === id && entry.screen.kind === "report")) {
    return state;
  }
  const report = result.kind === "report" ? result.report : null;
  return {
    ...state,
    trail: state.trail.map((entry) =>
      entry.id === id && entry.screen.kind === "report"
        ? { id, screen: { ...entry.screen, domain: report?.domain ?? entry.screen.domain, result } }
        : entry,
    ),
    sites: report === null ? state.sites : withSite(state.sites, report),
  };
};
