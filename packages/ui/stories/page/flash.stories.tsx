import type { ReactElement } from "react";
import { Flash } from "../../src/core/flash.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Page/Flash",
  component: Flash,
  parameters: {
    docs: {
      description: { component: "Toast-style flash notifications for info and error messages." },
    },
  },
};

export const Types = group(0, (): ReactElement => (
  <>
    <Template style={{ position: "relative", minHeight: "120px" }}>
      <Flash id="flash-types-info" kind={"info"}>
        This is an info message
      </Flash>
    </Template>
    <Template style={{ position: "relative", minHeight: "120px" }}>
      <Flash id="flash-types-error" kind={"error"}>
        Something went wrong
      </Flash>
    </Template>
  </>
));

export const WithTitles = group(1, (): ReactElement => (
  <>
    <Template style={{ position: "relative", minHeight: "120px" }}>
      <Flash id="flash-with-titles-info-titled" kind={"info"} title="Success">
        Your changes have been saved
      </Flash>
    </Template>
    <Template style={{ position: "relative", minHeight: "120px" }}>
      <Flash id="flash-with-titles-error-titled" kind={"error"} title="Error">
        Could not save your changes
      </Flash>
    </Template>
  </>
));
