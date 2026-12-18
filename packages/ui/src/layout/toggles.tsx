import { m } from "@isagentready/i18n";
import { useEffect, useState, type ReactElement } from "react";
import { Tabs, type Tab } from "../atoms/tabs.tsx";
import { cx } from "../lib/cx.ts";

/** Asks the application to change the locale. The application navigates to the other prefix. */
export const setLocaleEvent = "phx:set-locale";
/** Asks the application to change the theme. */
export const setThemeEvent = "phx:set-theme";

const dispatch = (type: string, value: string): void => {
  window.dispatchEvent(new CustomEvent(type, { detail: { value } }));
};

const languageTabs: ReadonlyArray<Tab> = [
  { id: "en", label: "EN", ariaLabel: "English" },
  { id: "nl", label: "NL", ariaLabel: "Nederlands" },
];

const themeTabs = (iconClass: string): ReadonlyArray<Tab> => [
  { id: "system", icon: "ph-desktop", iconClass, ariaLabel: m.default_system_theme_9a0a34d7() },
  { id: "light", icon: "ph-sun", iconClass, ariaLabel: m.default_light_theme_f7fb25e8() },
  { id: "dark", icon: "ph-moon", iconClass, ariaLabel: m.default_dark_theme_448da3ce() },
];

type ToggleProps = { readonly id: string; readonly size?: "sm" | "md" | undefined };

/** The EN and NL toggle. It follows `<html lang>`. */
export const LanguageToggle = ({ id, size = "md" }: ToggleProps): ReactElement => (
  <Tabs
    id={id}
    mode="toggle"
    ariaLabel={m.default_language_5e674e45()}
    activeAttr="lang"
    activeSelector="html"
    onChange={(locale) => dispatch(setLocaleEvent, locale)}
    size={size}
    data-static-indicator=""
    tabs={languageTabs}
  />
);

const isDark = (): boolean => document.documentElement.dataset["theme"] === "dark";

/** A switch between the light and the dark theme. The thumb follows `data-theme` on `<html>`. */
export const ThemeSwitch = (): ReactElement => {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const sync = (): void => setDark(isDark());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={m.web_dark_theme_448da3ce()}
      onClick={() => dispatch(setThemeEvent, isDark() ? "light" : "dark")}
      className="relative flex h-[22px] w-10 shrink-0 cursor-pointer items-center rounded-full bg-primary p-[3px] before:absolute before:-inset-[11px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      <span
        className={cx(
          "size-4 rounded-full bg-primary-content motion-safe:transition-transform",
          dark && "translate-x-[18px]",
        )}
      />
    </button>
  );
};

/** The system, light and dark toggle. It follows `data-theme-choice` on `<html>`. */
export const ThemeToggle = ({ id, size = "md" }: ToggleProps): ReactElement => (
  <Tabs
    id={id}
    mode="toggle"
    ariaLabel={m.default_theme_6290ccec()}
    activeAttr="data-theme-choice"
    activeSelector="html"
    onChange={(theme) => dispatch(setThemeEvent, theme)}
    size={size}
    data-static-indicator=""
    tabs={themeTabs(size === "sm" ? "size-4 opacity-75" : "size-5 opacity-75")}
  />
);
