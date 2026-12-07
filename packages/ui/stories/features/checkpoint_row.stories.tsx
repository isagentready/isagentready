import type { ReactElement } from "react";
import { CheckpointRow } from "../../src/features/checkpoint-row.tsx";
import { CheckpointChips } from "../../src/features/checkpoint-chips.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Checkpoint Row",
  component: CheckpointRow,
  parameters: {
    docs: {
      description: {
        component:
          "Compact checkpoint result row with status icon, label, points, and optional expandable detail. Designed for use inside category sections or card containers.",
      },
    },
  },
};

export const Statuses = group(0, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-statuses-pass"
        label="robots.txt present"
        points="3/3"
        status="pass"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-statuses-fail"
        label="llms.txt"
        points="0/3"
        status="fail"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-statuses-partial"
        label="AI crawler directives"
        points="1/3"
        status="partial"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-statuses-skip"
        label="Rate limiting signals"
        status="skip"
      />
    </Template>
  </>
));

export const WithDetail = group(1, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-with-detail-pass-detail"
        detail="Found valid sitemap.xml with 1,247 URLs"
        label="XML sitemap"
        points="3/3"
        status="pass"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-with-detail-fail-detail"
        detail="No llms.txt found at /llms.txt"
        label="llms.txt"
        points="0/3"
        status="fail"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-with-detail-partial-detail"
        detail="Only GPTBot blocked, missing ClaudeBot and PerplexityBot"
        label="AI crawler directives"
        points="1/3"
        status="partial"
      />
    </Template>
  </>
));

export const Expandable = group(2, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-single-expandable"
        detail="Only GPTBot blocked, missing other crawlers"
        label="AI crawler directives"
        points="1/3"
        status="partial"
      >
        <div className="bg-base-content/[0.04] rounded-xl p-4">
          <div className="flex items-start gap-3">
            <span className="ph-lightbulb-fill size-5 text-[#FBBF24] shrink-0 mt-0.5" />
            <div>
              <h5 className="text-sm font-bold font-display uppercase tracking-wide">
                Add robots.txt AI directives
              </h5>
              <p className="text-sm opacity-60 mt-1">
                Specify which AI crawlers can access your content.
              </p>
              <pre className="bg-[#1A1D23] rounded-lg p-3 text-sm font-mono text-[#F0F0F0] overflow-x-auto mt-3">
                {
                  "User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /"
                }
              </pre>
            </div>
          </div>
        </div>
      </CheckpointRow>
    </Template>
  </>
));

export const ExpandableFail = group(3, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-single-expandable-fail"
        detail="No llms.txt found"
        label="llms.txt"
        points="0/3"
        status="fail"
      >
        <div className="bg-base-content/[0.04] rounded-xl p-4">
          <div className="flex items-start gap-3">
            <span className="ph-lightbulb-fill size-5 text-[#E8614D] shrink-0 mt-0.5" />
            <div>
              <h5 className="text-sm font-bold font-display uppercase tracking-wide">
                Create llms.txt
              </h5>
              <p className="text-sm opacity-60 mt-1">
                Add a /llms.txt file that describes your site for AI agents in plain text.
              </p>
            </div>
          </div>
        </div>
      </CheckpointRow>
    </Template>
  </>
));

export const ExpandedChipRow = group(4, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-single-expanded-chip-row"
        detail="No robots.txt found at /robots.txt"
        label="robots.txt present"
        points="0/10"
        status="fail"
      >
        <CheckpointChips
          definition={{
            arPracticeIds: ["AR-FIND-01"],
            stage: "find",
            strength: "MUST",
            evidenceType: "scanner_data",
          }}
          aggregate={{ applicableFailRate: 0.18 }}
          detailPath="/en/methodology/checkpoints/ia.robots-txt"
        />
      </CheckpointRow>
    </Template>
  </>
));

export const CustomIcons = group(5, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-custom-icons-shield-pass"
        icon="ph-shield-check-fill"
        label="HTTPS enabled"
        points="3/3"
        status="pass"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-custom-icons-lock-fail"
        icon="ph-lock-open-fill"
        label="HSTS header"
        points="0/3"
        status="fail"
      />
    </Template>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow
        id="checkpoint-row-custom-icons-code-partial"
        detail="Found JSON-LD but missing Organization and WebSite types"
        icon="ph-code-fill"
        label="JSON-LD markup"
        points="2/5"
        status="partial"
      />
    </Template>
  </>
));

export const NoPoints = group(6, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-base-200 overflow-hidden max-w-2xl">
      <CheckpointRow id="checkpoint-row-single-no-points" label="Meta robots tag" status="pass" />
    </Template>
  </>
));
