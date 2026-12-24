/** A page with the atoms and one chart, for the bundle size measurement. */
import { createRoot } from "react-dom/client";
import { ArrowLink } from "../../../src/atoms/arrow-link.tsx";
import { Badge } from "../../../src/atoms/badge.tsx";
import { Callout } from "../../../src/atoms/callout.tsx";
import { CopyButton } from "../../../src/atoms/copy-button.tsx";
import { DisplayHeading } from "../../../src/atoms/display-heading.tsx";
import { Eyebrow } from "../../../src/atoms/eyebrow.tsx";
import { LetterGrade } from "../../../src/atoms/letter-grade.tsx";
import { Pagination } from "../../../src/atoms/pagination.tsx";
import { Skeleton } from "../../../src/atoms/skeleton.tsx";
import { Tabs } from "../../../src/atoms/tabs.tsx";
import { TextLink } from "../../../src/atoms/text-link.tsx";
import { VsBadge } from "../../../src/atoms/vs-badge.tsx";
import { legacyScale, ScoreGauge } from "../../../src/charts/charts.tsx";
import { legacyScoreBands } from "../../../src/lib/helpers.tsx";

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <main>
      <Eyebrow>Readiness</Eyebrow>
      <DisplayHeading>example.com</DisplayHeading>
      <Badge variant="green">READY</Badge>
      <LetterGrade score={82} bands={legacyScoreBands} />
      <ScoreGauge scale={legacyScale} id="gauge" value={82} size="md" color="auto" showGrade />
      <Tabs
        id="tabs"
        mode="tabs"
        ariaLabel="Result sections"
        active="overview"
        tabs={[{ id: "overview", label: "Overview" }]}
      />
      <Callout type="note">Note</Callout>
      <CopyButton text="npm install example" />
      <ArrowLink href="/rankings" />
      <TextLink href="/about">About</TextLink>
      <Skeleton />
      <VsBadge />
      <Pagination page={1} totalPages={5} baseUrl="/rankings" />
    </main>,
  );
}
