/**
 * The state of one instance of the app view. It is in memory only: the view
 * writes no storage and no cookie. Each function gives a new state.
 */
import type { Comparison, Sides } from "./comparison.ts";
import type { Report, SiteResult } from "./report.ts";

/** The number of sites that Home lists. */
const SITE_LIMIT = 10;

type HomeScreen = {
  readonly kind: "home";
  readonly input: string;
  /** Why the last address did not work. `invalid`: it is no address. `refused`: the scanner refuses it. */
  readonly problem: "invalid" | "refused" | null;
};

/** A site as the person gave it. */
export type Site = {
  readonly domain: string;
  /** The address with its scheme, for a scan. */
  readonly url: string;
};

export type ReportScreen = Site & {
  readonly kind: "report";
  /** Whether the person asked for a scan and got the report of a recent scan. */
  readonly recent: boolean;
  readonly result: Exclude<SiteResult, { kind: "running" }> | { readonly kind: "loading" };
};

type ScanPhase =
  | { readonly kind: "running"; readonly slow: boolean }
  /** The view reads no more. The scan can still finish. */
  | { readonly kind: "stopped" }
  /** The scan ended without a report. */
  | { readonly kind: "unfinished" }
  | { readonly kind: "limit"; readonly minutes: number }
  /** The scan did not start. */
  | { readonly kind: "failed"; readonly text: string | null };

export type ScanScreen = Site & {
  readonly kind: "scan";
  /** The time in milliseconds at which the view began to wait. */
  readonly startedAt: number;
  /** The time at which the view stops the wait. */
  readonly stopAt: number;
  readonly phase: ScanPhase;
};

/** The two address fields of a comparison. */
export type PairScreen = {
  readonly kind: "pair";
  readonly left: string;
  readonly right: string;
  /** Why the last addresses did not work. `refused`: the scanner refuses one of them. */
  readonly problem: "invalid_left" | "invalid_right" | "same" | "refused" | null;
};

type ComparePhase =
  | { readonly kind: "running"; readonly slow: boolean; readonly sides: Sides }
  /** The view reads no more. The scans can still finish. */
  | { readonly kind: "stopped"; readonly sides: Sides }
  /** Both sites have a report. The comparison needs a click, because its tool can start a scan. */
  | { readonly kind: "scanned"; readonly sides: Sides }
  /** The scan of at least one site ended without a report. */
  | { readonly kind: "unfinished"; readonly sides: Sides }
  | { readonly kind: "limit"; readonly minutes: number }
  | { readonly kind: "failed"; readonly text: string | null }
  | { readonly kind: "ready"; readonly comparison: Comparison };

export type CompareScreen = {
  readonly kind: "compare";
  readonly left: Site;
  readonly right: Site;
  /** The time in milliseconds at which the view began to wait. */
  readonly startedAt: number;
  /** The time at which the view stops the wait. */
  readonly stopAt: number;
  readonly phase: ComparePhase;
};

export type Screen = HomeScreen | ReportScreen | ScanScreen | PairScreen | CompareScreen;

interface Entry {
  /** An answer of the host names its screen with this number. A later screen has another number. */
  readonly id: number;
  readonly screen: Screen;
}

interface ListedSite {
  readonly domain: string;
  readonly score: Report["score"];
}

export interface AppState {
  /** The screens from Home to the current one. "Back" removes the last one. */
  readonly trail: ReadonlyArray<Entry>;
  readonly nextId: number;
  /** The sites with a report in this instance, the newest first. */
  readonly sites: ReadonlyArray<ListedSite>;
}

const HOME: Entry = { id: 0, screen: { kind: "home", input: "", problem: null } };

export const initialState: AppState = { trail: [HOME], nextId: 1, sites: [] };

export const current = (state: AppState): Entry => state.trail.at(-1) ?? HOME;

export const canGoBack = (state: AppState): boolean => state.trail.length > 1;

export const goBack = (state: AppState): AppState =>
  canGoBack(state) ? { ...state, trail: state.trail.slice(0, -1) } : state;

export const goHome = (state: AppState): AppState => ({
  ...state,
  trail: state.trail.slice(0, 1),
});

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

const withResult = (screen: ReportScreen, result: ReportScreen["result"]): ReportScreen => {
  if (result.kind !== "report") {
    return { ...screen, result };
  }
  const { domain, scannedAt } = result.report;
  // The notice about a recent scan is for that scan, not for a newer one.
  const isSameScan =
    screen.result.kind === "report" && screen.result.report.scannedAt === scannedAt;
  return { ...screen, domain, recent: screen.recent && isSameScan, result };
};

/** Gives the report screen `id` its result. A screen that is gone changes nothing. */
export const settle = (state: AppState, id: number, result: ReportScreen["result"]): AppState => {
  if (!state.trail.some((entry) => entry.id === id && entry.screen.kind === "report")) {
    return state;
  }
  const report = result.kind === "report" ? result.report : null;
  return {
    ...state,
    trail: state.trail.map((entry) =>
      entry.id === id && entry.screen.kind === "report"
        ? { id, screen: withResult(entry.screen, result) }
        : entry,
    ),
    sites: report === null ? state.sites : withSite(state.sites, report),
  };
};

/**
 * Puts the report of a scan in the place of the scan screen. An older report of
 * the same site goes away too, so "Back" does not show it.
 */
export const finishScan = (
  state: AppState,
  scan: ScanScreen,
  report: Report,
  recent: boolean,
): AppState => {
  const before = goBack(state);
  const { screen } = current(before);
  const isOlder = screen.kind === "report" && screen.url === scan.url;
  const result = { kind: "report", report } as const;
  const next = open(isOlder ? goBack(before) : before, {
    kind: "report",
    domain: scan.domain,
    url: scan.url,
    recent,
    result,
  });
  return settle(next, current(next).id, result);
};

/** Changes the current screen in its place. An answer that is on its way still counts. */
export const update = (state: AppState, screen: Screen): AppState => ({
  ...state,
  trail: [...state.trail.slice(0, -1), { id: current(state).id, screen }],
});

/** Marks the wait on the current screen as slow. */
export const markSlow = (state: AppState): AppState => {
  const { screen } = current(state);
  if (screen.kind === "scan" && screen.phase.kind === "running") {
    return update(state, { ...screen, phase: { ...screen.phase, slow: true } });
  }
  if (screen.kind === "compare" && screen.phase.kind === "running") {
    return update(state, { ...screen, phase: { ...screen.phase, slow: true } });
  }
  return state;
};
