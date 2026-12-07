import type { ReactElement } from "react";
import { FormTextarea } from "../../src/forms/form-textarea.tsx";
import { group } from "../support.tsx";

export default {
  title: "Forms/Form Textarea",
  component: FormTextarea,
  parameters: {
    docs: {
      description: {
        component:
          "Multi-line text field in the same style as form_input. Set mono for code or file contents.",
      },
    },
  },
};

export const Labeled = group(0, (): ReactElement => (
  <>
    <FormTextarea
      id="form-textarea-single-labeled"
      label="Summary"
      placeholder="One sentence."
      rows={3}
    />
  </>
));

export const Mono = group(1, (): ReactElement => (
  <>
    <FormTextarea
      id="form-textarea-single-mono"
      label="robots.txt contents"
      mono
      rows={6}
      value={"User-agent: *\nDisallow: /admin\n"}
    />
  </>
));

export const WithError = group(2, (): ReactElement => (
  <>
    <FormTextarea
      id="form-textarea-single-with-error"
      error="This field is too long."
      label="Contents"
      rows={3}
    />
  </>
));
