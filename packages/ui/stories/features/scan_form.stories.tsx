import type { ReactElement } from "react";
import { ScanForm } from "../../src/features/scan-form.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Scan Form",
  component: ScanForm,
  parameters: {
    docs: {
      description: {
        component:
          "Composed URL input + CTA button for hero sections, landing cards, and empty states.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-single-default"
        placeholder="Enter website URL..."
        buttonText="Scan Now"
      />
    </Template>
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-sizes-sm"
        size="sm"
        placeholder="Enter website URL..."
        buttonText="Scan Now"
      />
    </Template>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-sizes-md"
        size="md"
        placeholder="Enter website URL..."
        buttonText="Scan Now"
      />
    </Template>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-sizes-lg"
        size="lg"
        placeholder="Enter website URL..."
        buttonText="Scan Now"
      />
    </Template>
  </>
));

export const CustomText = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-single-custom-text"
        buttonIcon="ph-magnifying-glass-bold"
        buttonText="Analyze"
        placeholder="Enter your website..."
      />
    </Template>
  </>
));

export const WithError = group(3, (): ReactElement => (
  <>
    <Template className="max-w-2xl mx-auto p-8">
      <ScanForm
        id="scan-form-single-with-error"
        placeholder="Enter website URL..."
        buttonText="Scan Now"
        error="Please enter a valid URL"
      />
    </Template>
  </>
));
