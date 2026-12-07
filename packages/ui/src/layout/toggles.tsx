import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { Tabs, type Tab } from "../atoms/tabs.tsx";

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
