import type { ReactElement } from "react";
import { FormSelect } from "../../src/forms/form-select.tsx";
import { group } from "../support.tsx";

export default {
  title: "Forms/Form Select",
  component: FormSelect,
  parameters: {
    docs: {
      description: {
        component: "Rounded dropdown select with optional leading icon and custom chevron.",
      },
    },
  },
};

export const Basic = group(0, (): ReactElement => (
  <>
    <FormSelect
      id="form-select-basic-default"
      options={["Option A", "Option B", "Option C"]}
      prompt="Choose an option..."
    />
    <FormSelect
      id="form-select-basic-pill"
      options={["Option A", "Option B", "Option C"]}
      prompt="Choose..."
      shape="pill"
    />
  </>
));

export const WithIcon = group(1, (): ReactElement => (
  <>
    <FormSelect
      id="form-select-with-icon-location"
      icon="ph-map-pin"
      options={[
        ["New York, NY", "ny"],
        ["Amsterdam, NL", "ams"],
        ["London, UK", "lon"],
      ]}
      value="ny"
    />
    <FormSelect
      id="form-select-with-icon-category"
      icon="ph-funnel"
      options={[
        ["All Categories", "all"],
        ["WebMCP", "discovery"],
        ["Structured Data", "search"],
        ["Security", "security"],
      ]}
      prompt="Filter by..."
    />
  </>
));

export const WithLabel = group(2, (): ReactElement => (
  <>
    <FormSelect
      id="form-select-with-label-labeled"
      icon="ph-globe"
      label="COUNTRY"
      options={[
        ["Netherlands", "nl"],
        ["United States", "us"],
        ["United Kingdom", "uk"],
        ["Germany", "de"],
      ]}
      prompt="Select country..."
    />
    <FormSelect
      id="form-select-with-label-with-error"
      error="Please select a plan"
      label="PLAN"
      options={[
        ["Free", "free"],
        ["Pro", "pro"],
        ["Enterprise", "enterprise"],
      ]}
      prompt="Select a plan..."
    />
  </>
));

export const Sizes = group(3, (): ReactElement => (
  <>
    <FormSelect
      id="form-select-sizes-small"
      icon="ph-map-pin"
      options={["Small", "Options"]}
      size="sm"
      value="Small"
    />
    <FormSelect
      id="form-select-sizes-medium"
      icon="ph-map-pin"
      options={["Medium", "Options"]}
      size="md"
      value="Medium"
    />
    <FormSelect
      id="form-select-sizes-large"
      icon="ph-map-pin"
      options={["Large", "Options"]}
      size="lg"
      value="Large"
    />
  </>
));
