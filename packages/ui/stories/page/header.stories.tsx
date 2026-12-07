import type { ReactElement } from "react";
import { Header } from "../../src/core/header.tsx";
import { group } from "../support.tsx";

export default {
  title: "Page/Header",
  component: Header,
  parameters: {
    docs: {
      description: { component: "Page header with title, optional subtitle, and action buttons." },
    },
  },
};

export const Simple = group(0, (): ReactElement => (
  <>
    <Header>Scan Results</Header>
  </>
));

export const WithSubtitle = group(1, (): ReactElement => (
  <>
    <Header subtitle={<>Detailed breakdown across 5 categories</>}>AI Readiness Report</Header>
  </>
));

export const WithActions = group(2, (): ReactElement => (
  <>
    <Header
      subtitle={<>Public leaderboard of AI agent readiness scores</>}
      actions={
        <>
          <button className="btn btn-primary btn-sm">Scan Website</button>
        </>
      }
    >
      Website Rankings
    </Header>
  </>
));
