import type { ReactElement } from "react";
import { Button } from "../../src/core/button.tsx";
import { CtaCard } from "../../src/features/cta-card.tsx";

export default {
  title: "Next/CTA Card",
  component: CtaCard,
  parameters: {
    docs: {
      description: {
        component:
          "A call to action. The split layout is a large card with a badge and two columns. The inline layout is one quiet row, for a page where another action must stay the strongest element.",
      },
    },
  },
};

const description =
  "robots.txt is one of 74 checks. The full scan also tests llms.txt, structured data, agent protocols and security headers.";

export const Split = {
  render: (): ReactElement => (
    <div className="max-w-4xl">
      <CtaCard
        editorial
        badgeIcon="ph-scan-duotone"
        badgeText="Full scan"
        title="Check all of example.com"
        description={description}
        action={
          <Button variant="primary" size="lg" icon="ph-scan-bold">
            Run the full scan
          </Button>
        }
      />
    </div>
  ),
};

export const Inline = {
  render: (): ReactElement => (
    <div className="max-w-4xl">
      <CtaCard
        layout="inline"
        badgeIcon="ph-scan-duotone"
        badgeText="Full scan"
        title="See the full AI readiness picture"
        description={description}
        action={
          <Button href="/en/" variant="outline" icon="ph-scan-bold">
            Scan a website
          </Button>
        }
      />
    </div>
  ),
};
