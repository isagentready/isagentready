/**
 * Generated sequences of Back, Forward, `go(2)`, reloads, router pushes and blocker answers around
 * the end of the hydration, in Chromium. Each sequence starts with a reload of one of four entries.
 * A later reload starts a new hydration on the entry that the browser shows, also while a blocker
 * decides. After the sequence, the test answers each open question and checks rules that do not
 * depend on the order of the acts. The rules apply to the acts after the last reload:
 * - The browser and the router history show the same path.
 * - The page did not reload, except for the reloads of the sequence.
 * - When the blocker refuses each traversal and the router made no push, the browser shows the
 *   loaded entry.
 * - When the blocker allows each traversal and the router made no push, the browser shows the
 *   entry of the last traversal of the visitor.
 */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  answer,
  asked,
  endHydration,
  registerWaitingBlocker,
  reloadEntry,
  settled,
  startHistoryPages,
  traverse,
  type HistoryPages,
} from "./fixtures/hydration-history/browser.ts";

const pages: Promise<HistoryPages> = startHistoryPages();

// The build of the script, and the start and the end of Chromium take long on a loaded machine.
beforeAll(() => pages, 120_000);

afterAll(async () => {
  await (await pages).close();
}, 60_000);

const paths = ["/en/a", "/en/b", "/en/c", "/en/d"];

type Policy = "refuse" | "allow" | "mixed";
type Act = "back" | "forward" | "go2" | "end" | "answer" | "push" | "reload";
const acts: ReadonlyArray<Act> = [
  "back",
  "forward",
  "go2",
  "end",
  "answer",
  "answer",
  "push",
  "reload",
];

/** A small seeded random number generator (mulberry32), so a failed seed runs again the same. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** The index of the current entry and the count of entries of the test, as the page knows them. */
const position = (page: Page, offset: number): Promise<{ index: number; last: number }> =>
  page.evaluate(
    (before) => ({
      index: Number(window.history.state?.__TSR_index ?? 0),
      last: window.history.length - 1 - before,
    }),
    offset,
  );

/** Waits until each traversal that the page started has its `popstate` event. */
const quiet = async (page: Page): Promise<void> => {
  await page.waitForTimeout(50);
  await page.waitForFunction(() => Reflect.get(window, "traversals") === 0, undefined, {
    timeout: 10_000,
  });
};

type Run = {
  readonly log: Array<string>;
  readonly answered: { count: number };
  readonly next: () => number;
  readonly policy: Policy;
};

/** Answers each open question, the oldest first. */
const answerOpen = async (page: Page, run: Run): Promise<boolean> => {
  const open = await page.evaluate(() => Reflect.get(window, "answers").length);
  if (open <= run.answered.count) {
    return false;
  }
  const refuse = run.policy === "mixed" ? run.next() < 0.5 : run.policy === "refuse";
  run.log.push(`answer ${run.answered.count} ${refuse ? "refuse" : "allow"}`);
  await answer(page, run.answered.count, refuse);
  run.answered.count += 1;
  // A refusal can start a traversal back. The next act reads the entry after its end.
  await quiet(page);
  return true;
};

const isTraversalAct = (chosen: Act): chosen is "back" | "forward" | "go2" =>
  chosen === "back" || chosen === "forward" || chosen === "go2";

/** Marks the document of the page and registers the blocker, after each load of a document. */
const startDocument = async (page: Page): Promise<void> => {
  await page.evaluate(() => Reflect.set(window, "sameDocument", true));
  await registerWaitingBlocker(page);
};

const isSameDocument = (page: Page): Promise<boolean> =>
  page.evaluate(() => Reflect.get(window, "sameDocument") === true);

/** Reloads the entry that the browser shows. The open questions end with the old document. */
const reload = async (page: Page, run: Run): Promise<void> => {
  await quiet(page);
  expect(await isSameDocument(page), run.log.join(", ")).toBe(true);
  await page.reload();
  await startDocument(page);
  run.answered.count = 0;
};

/** Runs a traversal of the visitor. Returns false when the history has no entry there. */
const visit = async (
  page: Page,
  run: Run,
  chosen: "back" | "forward" | "go2",
  offset: number,
): Promise<boolean> => {
  const { index, last } = await position(page, offset);
  const distance = { back: -1, forward: 1, go2: index + 2 <= last ? 2 : -2 }[chosen];
  if (index + distance < 0 || index + distance > last) {
    return false;
  }
  run.log.push(`go ${distance}`);
  await traverse(page, distance);
  return true;
};

const push = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const hydration = Reflect.get(window, "hydration");
    void hydration.afterHydration(async () => hydration.history.push("/en/e"));
  });

/** Runs one act of the visitor or of the page. Returns false when the act cannot run now. */
const act = async (page: Page, run: Run, chosen: Act, offset: number): Promise<boolean> => {
  if (chosen === "answer") {
    return answerOpen(page, run);
  }
  // After the hydration, the history of the router decides each traversal. It applies an old
  // distance or index when the visitor traverses or the router pushes during its question, so the
  // test waits for the answer there.
  if (await page.evaluate(() => Reflect.get(window, "hydrationDone") === true)) {
    await answerAll(page, run);
  }
  if (isTraversalAct(chosen)) {
    return visit(page, run, chosen, offset);
  }
  run.log.push(chosen);
  await { reload: () => reload(page, run), end: () => endHydration(page), push: () => push(page) }[
    chosen
  ]();
  return true;
};

/** Answers the open questions until no new question comes for a while. */
const answerAll = async (page: Page, run: Run): Promise<void> => {
  for (let quiet = 0; quiet < 3;) {
    quiet = (await answerOpen(page, run)) ? 0 : quiet + 1;
    await page.waitForTimeout(150);
  }
};

/** Writes each line of the log to the console too, when `HISTORY_LOG` is set. */
const traceLog = (page: Page, run: Run, seed: number): void => {
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      run.log.push(`document ${new URL(frame.url()).pathname}`);
    }
  });
  if (process.env["HISTORY_LOG"] === undefined) {
    return;
  }
  const { log } = run;
  log.push = (...lines: Array<string>): number => {
    console.log(seed, ...lines);
    return Array.prototype.push.apply(log, lines);
  };
};

/** What the acts did in the last document of the sequence. */
type Done = { readonly pushed: boolean; readonly loaded: string; readonly visited: string };

/** The path that the browser must show at the end, or the shown path when no rule applies. */
const expectedPath = (run: Run, done: Done, shown: string): string => {
  if (done.pushed || run.policy === "mixed") {
    return shown;
  }
  return run.policy === "refuse" ? done.loaded : done.visited;
};

const shownPath = (page: Page): Promise<string> => page.evaluate(() => window.location.pathname);

/** What the acts did after one more act that ran. */
const doneAfter = async (page: Page, done: Done, chosen: Act): Promise<Done> => {
  if (chosen === "reload") {
    const loaded = await shownPath(page);
    return { pushed: false, loaded, visited: loaded };
  }
  return {
    ...done,
    pushed: done.pushed || chosen === "push",
    visited: isTraversalAct(chosen) ? await shownPath(page) : done.visited,
  };
};

/** Runs the acts of the sequence. */
const runActs = async (page: Page, run: Run, offset: number, loaded: string): Promise<Done> => {
  let done: Done = { pushed: false, loaded, visited: loaded };
  const steps = 3 + Math.floor(run.next() * 5);
  for (let step = 0; step < steps; step += 1) {
    const chosen = acts[Math.floor(run.next() * acts.length)] ?? "answer";
    if (await act(page, run, chosen, offset)) {
      done = await doneAfter(page, done, chosen);
    }
  }
  return done;
};

const runSequence = async (seed: number): Promise<void> => {
  const next = random(seed);
  const policy: Policy = (["refuse", "allow", "mixed"] as const)[seed % 3] ?? "mixed";
  const loadedIndex = Math.floor(next() * paths.length);
  const page = await (await pages).openTab();
  await reloadEntry(page, paths, loadedIndex);
  // The first entry of a new tab is `about:blank`. The test does not traverse to it.
  const offset = await page.evaluate((count) => window.history.length - count, paths.length);
  await startDocument(page);
  const run: Run = {
    log: [`seed ${seed} ${policy} loaded ${loadedIndex}`],
    answered: { count: 0 },
    next,
    policy,
  };
  traceLog(page, run, seed);
  const done = await runActs(page, run, offset, paths[loadedIndex] ?? "");
  run.log.push("end");
  await endHydration(page);
  await answerAll(page, run);
  const shown = await settled(page);
  const facts = {
    log: run.log.join(", "),
    asked: (await asked(page)).join(", "),
    shown,
    sameDocument: await isSameDocument(page),
  };
  expect(facts).toEqual({
    ...facts,
    shown: { browser: expectedPath(run, done, shown.browser), router: shown.browser },
    sameDocument: true,
  });
  await page.close();
};

const seeds = Array.from(
  { length: Number(process.env["HISTORY_SEQUENCES"] ?? 24) },
  (_, n) => n + 1,
);

describe("hydrationHistory with generated sequences", { timeout: 60_000 }, () => {
  it.each(seeds)("keeps the browser and the router on the same entry, seed %i", runSequence);
});
