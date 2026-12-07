import type { Preview } from "@storybook/react-vite";
import type { ReactElement } from "react";
import "./storybook.css";

/** True for a story that renders a Phoenix example story, which has no variation sandbox. */
const isExample = (parameters: Readonly<Record<string, unknown>>): boolean => {
  const phoenix = parameters["phoenix"];
  return (
    typeof phoenix === "object" && phoenix !== null && Reflect.get(phoenix, "example") === true
  );
};

/** The theme of the page: `light` or `dark`, from the toolbar or from `?globals=theme:dark`. */
const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Color theme",
      toolbar: { title: "Theme", icon: "mirror", items: ["light", "dark"], dynamicTitle: true },
    },
  },
  initialGlobals: { theme: "light" },
  decorators: [
    (Story, context): ReactElement => {
      document.documentElement.setAttribute(
        "data-theme",
        context.globals["theme"] === "dark" ? "dark" : "light",
      );
      return (
        <div className={isExample(context.parameters) ? "psb-sandbox psb-example" : "psb-sandbox"}>
          <Story />
        </div>
      );
    },
  ],
  parameters: { layout: "fullscreen" },
};

export default preview;
