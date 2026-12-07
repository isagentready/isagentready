import type { ReactElement } from "react";
import { UrlInput } from "../../src/forms/url-input.tsx";
import { group } from "../support.tsx";

export default {
  title: "Forms/Url Input",
  component: UrlInput,
  parameters: {
    docs: {
      description: {
        component:
          "URL input with debounced favicon preview. A stable id, name, or Phoenix field enables the favicon hook and associated content.",
      },
    },
  },
};

export const Basic = group(0, (): ReactElement => (
  <>
    <UrlInput id="url-input-basic-empty" placeholder="https://example.com" />
    <UrlInput
      id="url-input-basic-prefilled"
      placeholder="https://example.com"
      value="https://github.com"
    />
  </>
));

export const WithLabel = group(1, (): ReactElement => (
  <>
    <UrlInput
      id="url-input-with-label-labeled"
      label="WEBSITE URL"
      placeholder="https://example.com"
    />
    <UrlInput
      id="url-input-with-label-with-error"
      error="Please enter a valid URL"
      label="WEBSITE"
      placeholder="https://example.com"
    />
  </>
));

export const Sizes = group(2, (): ReactElement => (
  <>
    <UrlInput
      id="url-input-sizes-small"
      placeholder="Small URL input"
      size="sm"
      value="https://google.com"
    />
    <UrlInput
      id="url-input-sizes-medium"
      placeholder="Medium URL input"
      size="md"
      value="https://github.com"
    />
    <UrlInput
      id="url-input-sizes-large"
      placeholder="Large URL input"
      size="lg"
      value="https://stripe.com"
    />
  </>
));
