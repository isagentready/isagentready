import type { ReactElement } from "react";
import { WorkspaceSignIn } from "../../src/monitoring/workspace-sign-in.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Monitoring/Workspace Sign In",
  component: WorkspaceSignIn,
  parameters: {
    docs: {
      description: {
        component: "Private-link access to the monitoring workspace in both supported locales.",
      },
    },
  },
};

export const English = group(0, (): ReactElement => (
  <Template className="bg-base-100 py-8">
    <WorkspaceSignIn locale="en" />
  </Template>
));

export const DutchError = group(1, (): ReactElement => (
  <Template className="bg-base-100 py-8">
    <WorkspaceSignIn locale="nl" error="Vul een geldig e-mailadres in." />
  </Template>
));

export const Confirmation = group(2, (): ReactElement => (
  <Template className="bg-base-100 py-8">
    <WorkspaceSignIn locale="en" message="Check your email for your private workspace link." />
  </Template>
));
