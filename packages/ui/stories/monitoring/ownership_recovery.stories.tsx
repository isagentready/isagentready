import type { ReactElement } from "react";
import { OwnershipRecovery } from "../../src/monitoring/ownership-recovery.tsx";
import { group } from "../support.tsx";

export default {
  title: "Monitoring/Ownership Recovery",
  component: OwnershipRecovery,
  parameters: {
    docs: {
      description: {
        component: "Ownership recovery before and after selecting a verification method.",
      },
    },
  },
};

export const ChooseMethod = group(0, (): ReactElement => (
  <OwnershipRecovery locale="en" domain="example.com" />
));

export const DnsInstructions = group(1, (): ReactElement => (
  <OwnershipRecovery
    locale="nl"
    domain="example.com"
    instructions={{
      method: "dns",
      recordName: "_agentready.example.com",
      challenge: "agentready-verification=storybook",
      expiresAt: new Date("2026-09-01T09:00:00Z"),
    }}
  />
));
