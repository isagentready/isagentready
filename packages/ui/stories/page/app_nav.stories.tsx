import { useEffect, type ReactElement, type ReactNode } from "react";
import { AppNav } from "../../src/layout/app-nav.tsx";
import { group } from "../support.tsx";

export default {
  title: "Page/App Nav",
  component: AppNav,
  parameters: {
    docs: {
      description: {
        component:
          "Sticky site header with floating island nav, BETA badge, theme toggle, and CTA glow. Three-zone layout with glass morphism. Responsive with mobile hamburger menu.",
      },
    },
  },
};

// Contain the absolute-positioned sentinel and hide the fixed mobile overlay.
const frameStyle = `
  .psb-sandbox #nav-sentinel { position: relative; }
  .psb-sandbox #mobile-menu { display: none !important; }
  .psb-sandbox #app-header { position: relative; }
`;

const scrolledScript = `
  requestAnimationFrame(() => {
    document.querySelectorAll("#app-header").forEach(el => el.classList.add("nav-scrolled"));
  });
`;

const Frame = ({
  children,
  scrolled = false,
}: {
  readonly children: ReactNode;
  readonly scrolled?: boolean;
}): ReactElement => {
  // A script in a React render does not run in the browser, so the story adds the class itself.
  useEffect(() => {
    if (scrolled) {
      document
        .querySelectorAll("#app-header")
        .forEach((header) => header.classList.add("nav-scrolled"));
    }
  }, [scrolled]);
  return (
    <div className="relative overflow-hidden rounded-[1.25rem] border border-base-content/5">
      <style>{frameStyle}</style>
      {children}
      {scrolled && <script>{scrolledScript}</script>}
    </div>
  );
};

export const ActiveStates = group(0, (): ReactElement => (
  <>
    <Frame>
      <AppNav id="app-nav-active-states-scanner" currentPath="/" />
    </Frame>
    <Frame>
      <AppNav id="app-nav-active-states-rankings" currentPath="/rankings" />
    </Frame>
    <Frame>
      <AppNav id="app-nav-active-states-about" currentPath="/about" />
    </Frame>
    <Frame>
      <AppNav id="app-nav-active-states-none" currentPath="/scans/abc-123" />
    </Frame>
  </>
));

export const Scrolled = group(1, (): ReactElement => (
  <Frame scrolled>
    <AppNav id="app-nav-single-scrolled" currentPath="/" />
  </Frame>
));
