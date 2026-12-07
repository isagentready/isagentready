import type { ReactElement } from "react";
import { FormInput } from "../../src/forms/form-input.tsx";
import { group } from "../support.tsx";

export default {
  title: "Forms/Form Input",
  component: FormInput,
  parameters: {
    docs: {
      description: {
        component:
          "Rounded text input with optional leading/trailing icons. Supports default and pill shapes.",
      },
    },
  },
};

export const Shapes = group(0, (): ReactElement => (
  <>
    <FormInput id="form-input-shapes-default" placeholder="Enter URL..." shape="default" />
    <FormInput id="form-input-shapes-pill" placeholder="Search..." shape="pill" />
  </>
));

export const WithIcons = group(1, (): ReactElement => (
  <>
    <FormInput
      id="form-input-with-icons-leading-icon"
      icon="ph-globe"
      placeholder="https://example.com"
    />
    <FormInput
      id="form-input-with-icons-trailing-icon"
      placeholder="Enter email..."
      trailingIcon="ph-envelope"
    />
    <FormInput
      id="form-input-with-icons-both-icons"
      icon="ph-magnifying-glass"
      placeholder="Search websites..."
      shape="pill"
      trailingIcon="ph-funnel"
    />
  </>
));

export const WithLabel = group(2, (): ReactElement => (
  <>
    <FormInput
      id="form-input-with-label-labeled"
      icon="ph-globe"
      label="WEBSITE URL"
      placeholder="https://example.com"
    />
    <FormInput
      id="form-input-with-label-with-error"
      error="Please enter a valid email address"
      icon="ph-envelope"
      label="EMAIL"
      placeholder="you@example.com"
    />
  </>
));

export const Sizes = group(3, (): ReactElement => (
  <>
    <FormInput id="form-input-sizes-small" icon="ph-globe" placeholder="Small input" size="sm" />
    <FormInput id="form-input-sizes-medium" icon="ph-globe" placeholder="Medium input" size="md" />
    <FormInput id="form-input-sizes-large" icon="ph-globe" placeholder="Large input" size="lg" />
  </>
));
