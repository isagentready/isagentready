/**
 * The hydration history in Chromium, with the real history of the browser. happy-dom does not
 * traverse history entries, so only a browser shows where a Back or a Forward ends.
 */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  allowAll,
  answer,
  asked,
  endHydration,
  followFragment,
  pushRoute,
  registerWaitingBlocker,
  reloadEntry,
  routerEntry,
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

const openTab = async (): Promise<Page> => (await pages).openTab();

const privacyAboutContact = ["/en/privacy", "/en/about", "/en/contact"];

// Each test waits for several traversals of the browser. A loaded machine needs more time than the
// default of 5 seconds.
describe("hydrationHistory in Chromium", { timeout: 30_000 }, () => {
  it("returns to the loaded entry when a blocker refuses a Back of the hydration", async () => {
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/privacy"]);
    await page.close();
  });

  it("stays on the entry of the last traversal when a blocker refuses an earlier Back", async () => {
    // Issue 234: the history applied the distance of the refused Back to the entry of the Forward,
    // and the browser went to Contact.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    // A Back to Privacy during the hydration, and a Forward to About while the blocker waits.
    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, 1);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    // The blockers get the URL of the browser, not the rendered URL. The visitor came back to the
    // loaded entry, so no other question follows.
    expect(await asked(page)).toEqual(["BACK /en/privacy"]);
    await page.close();
  });

  it("asks again about the entry that shows after a traversal during a question", async () => {
    // The visitor goes Back to Terms, Back to Privacy and Forward to Terms. The browser then
    // shows the entry of the first question again. Before the fix, the browser stayed on Terms
    // while the router reported About.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/terms", "/en/about"], 2);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, -1);
    await traverse(page, 1);
    await answer(page, 0, true);
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/terms", "BACK /en/terms"]);
    await page.close();
  });

  it("goes back to the last allowed entry when a blocker refuses a later traversal", async () => {
    // The blocker allows the Back to Privacy after the visitor went on to Contact. It then refuses
    // Contact. Before the fix, the router reported Contact while the browser showed Privacy.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, 2);
    await answer(page, 0, false);
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/privacy", router: "/en/privacy" });
    expect(await asked(page)).toEqual(["BACK /en/privacy", "GO /en/contact"]);
    await page.close();
  });

  it("drops a navigation of the router during a question, and asks about the next Back", async () => {
    // Before the fix, the push cleared the Forward entries. The `go(1)` of the refusal then did
    // nothing, and the next Back went to Privacy without a question.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "asked").length > 0);
    await page.evaluate(() => {
      const hydration = Reflect.get(window, "hydration");
      void hydration.afterHydration(async () => hydration.history.push("/en/audits"));
    });
    await answer(page, 0, true);
    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });

    void page.evaluate(() => window.history.back());
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/privacy", "BACK /en/privacy"]);
    await page.close();
  });

  it("follows a Forward of the visitor that starts in the task of a refusal", async () => {
    // Before the fix, the history went Forward over the refused Back after the Forward of the
    // visitor, and the browser went to Contact.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/terms", "/en/about", "/en/contact"], 2);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "answers").length > 0);
    await page.evaluate(() => {
      window.history.forward();
      Reflect.get(window, "answers")[0](true);
    });
    await page.waitForFunction(() => Reflect.get(window, "hydrationDone") === true);
    await allowAll(page);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/terms"]);
    await page.close();
  });

  it("asks about a Back of the visitor that starts in the task of a refusal", async () => {
    // Before the fix, the history went Forward over the refused Back after the Back of the
    // visitor, and the browser showed Terms without a question about Privacy.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/terms", "/en/about", "/en/contact"], 2);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "answers").length > 0);
    await page.evaluate(() => {
      window.history.back();
      Reflect.get(window, "answers")[0](true);
    });
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/terms", "GO /en/privacy"]);
    await page.close();
  });

  it("does not wait for a held navigation when a blocker waits for it", async () => {
    // Before the fix, the decision waited for the blocker, and the blocker waited for the held
    // navigation, which the history dropped only after the decision.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await page.evaluate(() => {
      const hydration = Reflect.get(window, "hydration");
      const navigation = hydration.afterHydration(async () => hydration.history.push("/en/audits"));
      hydration.history.block({
        enableBeforeUnload: false,
        blockerFn: async ({ action }: { action: string }) => {
          if (action === "PUSH" || action === "REPLACE") {
            return false;
          }
          await navigation;
          return true;
        },
      });
    });

    await traverse(page, -1);
    await endHydration(page);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    await page.close();
  });

  it("drops chained navigations of the router during a question", async () => {
    // Before the fix, the second push ran after the decision and cleared the Forward entries. The
    // next Back then went to Privacy without a question.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "asked").length > 0);
    await page.evaluate(() => {
      const hydration = Reflect.get(window, "hydration");
      void hydration
        .afterHydration(async () => hydration.history.push("/en/audits"))
        .then(() => hydration.afterHydration(async () => hydration.history.push("/en/terms")));
    });
    await answer(page, 0, true);
    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });

    void page.evaluate(() => window.history.back());
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/privacy", "BACK /en/privacy"]);
    await page.close();
  });

  it("gives the blockers the index of the loaded entry as the current index", async () => {
    // Before the fix, the current location had the index of the browser entry, so the blockers got
    // the same index for both locations.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 2);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/contact", router: "/en/contact" });
    expect(await page.evaluate(() => Reflect.get(window, "indexes"))).toEqual([[2, 1]]);
    await page.close();
  });

  it("gives the entry of a fragment link one key and the next index", async () => {
    // Issue 281: the entry had no state. The history gave it the index 0, and a new key at each
    // read, so the router did not find the scroll position of the entry after a Back.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await endHydration(page);
    await settled(page);

    await followFragment(page, "team");
    const entry = await routerEntry(page);
    await pushRoute(page, "/en/audits");
    await traverse(page, -1);

    expect(entry).toEqual({ href: "/en/about#team", index: 2, key: expect.any(String) });
    expect(await routerEntry(page)).toEqual(entry);
    await page.close();
  });

  it("keeps the index for a second click on the same fragment link", async () => {
    // The browser replaces the entry then, and the new entry has no state again.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await endHydration(page);
    await settled(page);

    await followFragment(page, "team");
    await followFragment(page, "team");

    expect(await routerEntry(page)).toMatchObject({ href: "/en/about#team", index: 2 });
    await page.close();
  });

  it("gives an entry that a page script pushed without a state a key and the next index", async () => {
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await endHydration(page);
    await settled(page);

    await page.evaluate(() => window.history.pushState(null, "", "#team"));
    const entry = await routerEntry(page);
    await pushRoute(page, "/en/audits");
    await traverse(page, -1);

    expect(entry).toEqual({ href: "/en/about#team", index: 2, key: expect.any(String) });
    expect(await routerEntry(page)).toEqual(entry);
    await page.close();
  });

  it("asks about a traversal from the entry of a fragment link, and goes back to it", async () => {
    // Issue 281: the fragment entry had the index 0 of Privacy, so the blocker got no question.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/about"], 1);
    await endHydration(page);
    await settled(page);
    await followFragment(page, "team");
    await page.reload();
    await registerWaitingBlocker(page);

    await traverse(page, -2);
    await endHydration(page);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await routerEntry(page)).toMatchObject({ href: "/en/about#team", index: 2 });
    expect(await asked(page)).toEqual(["GO /en/privacy"]);
    await page.close();
  });

  it("gives the entries before the start of the history an index too", async () => {
    // The visitor follows a fragment link before the script of the page runs, and reloads. The
    // history then wrote the index 0 into the entry of the fragment link.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/about"], 1);
    await page.evaluate(() => {
      // The history of the router does not see this push.
      History.prototype.pushState.call(window.history, null, "", "#team");
    });
    await page.reload();
    await endHydration(page);
    await settled(page);

    expect(await routerEntry(page)).toMatchObject({ href: "/en/about#team", index: 2 });
    await page.close();
  });
});
