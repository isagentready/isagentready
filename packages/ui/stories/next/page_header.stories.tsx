import type { ReactElement } from "react";
import { PageHeader } from "../../src/core/header.tsx";
import { group } from "../support.tsx";

export default {
  title: "Next/PageHeader",
  component: PageHeader,
  parameters: {
    docs: {
      description: {
        component:
          "The header of a content page. Each content page uses the same top offset, title size and lead size.",
      },
    },
  },
};

export const Simple = group(0, (): ReactElement => <PageHeader>Contact</PageHeader>);

export const WithLead = group(1, (): ReactElement => (
  <PageHeader lead="Scan, test and fix your website for AI agents.">Tools</PageHeader>
));

export const WithKicker = group(2, (): ReactElement => (
  <PageHeader
    kicker={
      <a href="#tools" className="link text-sm">
        All tools
      </a>
    }
    lead="Test which crawlers your robots.txt allows."
  >
    Robots.txt tester
  </PageHeader>
));

export const WithActions = group(3, (): ReactElement => (
  <PageHeader
    lead="Follow the readiness of the sites that you own."
    actions={<button className="btn btn-primary btn-sm">Add site</button>}
  >
    Monitoring
  </PageHeader>
));
