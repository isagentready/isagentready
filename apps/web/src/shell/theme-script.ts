/**
 * The inline theme script of the document head. A port of the script in `root.html.heex`.
 * It runs before the first paint, so the page never shows the wrong theme. The script also
 * handles the theme and locale events of the design system toggles.
 */
import { m } from "@isagentready/i18n";
import { htmlSafeJson } from "./json.ts";

const body = `
  const html = document.documentElement;
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  // \`undefined\` means that the browser blocks the storage. \`null\` means that no choice is stored.
  const read = () => { try { return localStorage.getItem("phx:theme"); } catch { return undefined; } };
  // \`true\` when the storage holds the choice of this page. A full or blocked storage fails the write.
  let saved = true;
  const write = (value) => { try { value === null ? localStorage.removeItem("phx:theme") : localStorage.setItem("phx:theme", value); saved = true; } catch { saved = false; } };
  const resolveTheme = (choice) => choice === "system" ? (mq.matches ? "dark" : "light") : choice;
  const themeIcons = { system: "ph-desktop", light: "ph-sun", dark: "ph-moon" };
  const syncIcons = (choice) => {
    const icon = themeIcons[choice] || "ph-desktop";
    document.querySelectorAll(".theme-toggle-track").forEach((btn) => {
      const el = btn.querySelector("span");
      if (!el) return;
      Object.values(themeIcons).forEach((c) => el.classList.remove(c));
      el.classList.add(icon);
      btn.setAttribute("aria-label", LABELS[choice] || "Toggle theme");
    });
  };
  const currentChoice = () => html.getAttribute("data-theme-choice") || "system";
  const render = (choice) => {
    html.setAttribute("data-theme-choice", choice);
    html.setAttribute("data-theme", resolveTheme(choice));
    syncIcons(choice);
  };
  // Only a choice of the visitor writes to the storage.
  const applyTheme = (choice) => {
    write(choice === "system" ? null : choice);
    render(choice);
  };
  // Shows the stored choice. When the storage is blocked, or does not hold the choice of this page,
  // the page keeps its own choice.
  const showStored = () => {
    const stored = read();
    render(stored === undefined || !saved ? currentChoice() : stored || "system");
  };
  showStored();
  mq.addEventListener("change", () => render(currentChoice()));
  // A storage event can be old: the browser queues the events for a page in the back/forward
  // cache. So the script shows the current stored choice, not the value of the event.
  // Another page wrote the choice, or cleared the storage (an event without a key).
  window.addEventListener("storage", (e) => {
    if (e.key !== "phx:theme" && e.key !== null) return;
    saved = true;
    showStored();
  });
  // A page from the back/forward cache keeps the attributes of the moment the visitor left it.
  // Another page can have changed the choice since then. The browser can send that storage event
  // after pageshow, or not at all, so the script shows the stored choice before the next paint.
  window.addEventListener("pageshow", (e) => { if (e.persisted) showStored(); });
  // The animation of the last theme transition. Chromium 159 can crash when the back/forward cache
  // restores a page with this animation and the visitor then changes the theme again.
  let reveal = null;
  window.addEventListener("pagehide", () => { if (reveal) reveal.cancel(); reveal = null; });
  const animateTheme = (choice, origin) => {
    if (!document.startViewTransition || !origin || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      applyTheme(choice);
      return;
    }
    const rect = origin.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    html.style.setProperty("--theme-x", x + "px");
    html.style.setProperty("--theme-y", y + "px");
    html.style.setProperty("--theme-r", maxRadius + "px");
    // The browser runs the update in a later frame. Until then, \`data-theme-pending\` holds the
    // choice that the update applies.
    html.setAttribute("data-theme-pending", choice);
    // A later choice can set the attribute before this update runs. The update then keeps it.
    const transition = document.startViewTransition(() => {
      if (html.getAttribute("data-theme-pending") === choice) html.removeAttribute("data-theme-pending");
      applyTheme(choice);
    });
    transition.ready.then(() => {
      reveal = html.animate(
        { clipPath: ["circle(0px at var(--theme-x) var(--theme-y))", "circle(var(--theme-r) at var(--theme-x) var(--theme-y))"] },
        { duration: 500, easing: "cubic-bezier(0.16, 1, 0.3, 1)", pseudoElement: "::view-transition-new(root)" }
      );
    }, () => {
      // The browser aborted the transition, for example on a navigation. The theme is already set.
    });
  };
  const origin = () => document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const cycle = { system: "light", light: "dark", dark: "system" };
  window.addEventListener("phx:cycle-theme", () => {
    const current = html.getAttribute("data-theme-choice") || "system";
    animateTheme(cycle[current] || "light", origin());
  });
  window.addEventListener("phx:set-theme", (e) => {
    const theme = e.detail && e.detail.value;
    if (theme === "system" || theme === "light" || theme === "dark") animateTheme(theme, origin());
  });
  window.addEventListener("phx:set-locale", (e) => {
    const locale = e.detail && e.detail.value;
    if (locale !== "en" && locale !== "nl") return;
    const current = html.getAttribute("lang") || "en";
    if (locale === current) return;
    const pathname = window.location.pathname.replace(/^\\/(en|nl)/, "");
    window.location.href = "/" + locale + (pathname || "/") + window.location.search + window.location.hash;
  });
`;

/** The script text for the current locale. */
export const themeScript = (): string =>
  `(() => {
  const LABELS = ${htmlSafeJson({
    system: m.default_theme_system_7924d267(),
    light: m.default_theme_light_7ea6d1aa(),
    dark: m.default_theme_dark_89f12b5a(),
  })};${body}})();`;
