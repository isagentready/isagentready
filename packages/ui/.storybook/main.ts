import tailwindcss from "@tailwindcss/vite";
import type { StorybookConfig } from "@storybook/react-vite";
import { clashDisplayFonts } from "../../../tooling/fonts/vite-plugin.ts";

const config: StorybookConfig = {
  framework: { name: "@storybook/react-vite", options: {} },
  stories: ["../stories/**/*.stories.tsx"],
  core: { disableTelemetry: true },
  // The stories render with fixed props, so Controls need no prop types. Docgen needs TypeScript 6.
  typescript: { reactDocgen: false },
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [...(viteConfig.plugins ?? []), tailwindcss(), clashDisplayFonts()],
  }),
};

export default config;
