import type { ReactElement } from "react";
import { CopyButton } from "../../src/atoms/copy-button.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Copy Button",
  component: CopyButton,
  parameters: {
    docs: {
      description: {
        component:
          "Clipboard copy button with confirmation feedback. Shows copy icon that transitions to check for 2 seconds.",
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-variants-subtle" text="Hello, world!" variant="subtle" />
    </Template>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-variants-default" text="Hello, world!" variant="default" />
    </Template>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-variants-primary" text="Hello, world!" variant="primary" />
    </Template>
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-sizes-sm" size="sm" text="npm install isagentready" />
    </Template>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-sizes-md" size="md" text="npm install isagentready" />
    </Template>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton id="copy-button-sizes-lg" size="lg" text="npm install isagentready" />
    </Template>
  </>
));

export const UrlCopy = group(2, (): ReactElement => (
  <>
    <Template className="flex items-center gap-4 p-8">
      <CopyButton
        id="copy-button-single-url-copy"
        label="Copy URL"
        text="https://isagentready.com/scans/abc123"
      />
    </Template>
  </>
));
