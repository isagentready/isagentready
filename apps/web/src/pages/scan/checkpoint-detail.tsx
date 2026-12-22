/**
 * The detail of one checkpoint: what the scan found, the fix with its steps, the check of the fix
 * and the sources. Text from the scanned site is a React text child, so React escapes it.
 */
import { getLocale, m } from "@isagentready/i18n";
import { CodeBlock, type CodeBlockProps } from "@isagentready/ui/atoms/code-block";
import { CheckpointRow, type CheckpointRowProps } from "@isagentready/ui/features/checkpoint-row";
import { CodeLines } from "@isagentready/ui/features/code-lines";
import { FixStepList, type FixStep } from "@isagentready/ui/features/fix-step-list";
import { ReferenceList } from "@isagentready/ui/features/references";
import { linkify } from "@isagentready/ui/helpers";
import type { ReactElement } from "react";
import { internalDetailHref, localizedReferences } from "./paths.ts";
import type { PageCheckpoint } from "./report-copy.ts";

type FixStepView = PageCheckpoint["fix"]["steps"][number];
type HighlightLanguage = NonNullable<CodeBlockProps["language"]>;
type CodeKind = NonNullable<FixStepView["code_kind"]>;

/** The title of a code block of a kind, and the language of its highlighting. */
const codeKinds: Readonly<
  Record<CodeKind, { readonly title: () => string; readonly language: HighlightLanguage }>
> = {
  json: { title: () => "JSON", language: "json" },
  html: { title: () => "HTML", language: "html" },
  nginx: { title: () => "nginx", language: "plain" },
  markdown: { title: () => "Markdown", language: "plain" },
  xml: { title: () => "XML", language: "html" },
  javascript: { title: () => "JavaScript", language: "javascript" },
  robots_txt: { title: () => "robots.txt", language: "plain" },
  http_headers: { title: m.web_http_headers_c00b6c8d, language: "plain" },
  dns_record: { title: m.web_dns_record_fcc37fa7, language: "plain" },
  text: { title: m.web_text_4ade3134, language: "plain" },
};

const stepOf = (step: FixStepView): FixStep => ({
  order: step.order,
  action: step.action,
  code:
    step.code_example === null || step.code_kind === null
      ? null
      : {
          code: step.code_example,
          title: codeKinds[step.code_kind].title(),
          language: codeKinds[step.code_kind].language,
        },
});

/** The first code example of the fix, with the kind of the code as its title. */
export const fixCode = (
  checkpoint: PageCheckpoint,
): { readonly title: string; readonly text: string } | null => {
  const code = checkpoint.fix.steps.map(stepOf).find((step) => step.code !== null)?.code;
  return code === null || code === undefined ? null : { title: code.title, text: code.code };
};

/**
 * The checkpoint page with the stable id and the legacy ids, then the sources. A link to a page
 * of the site opens that page in the locale of the scan page.
 */
const references = (cp: PageCheckpoint): ReadonlyArray<{ title: string; url: string }> => {
  const locale = getLocale();
  const name = `${m.default_checkpoint_58f0eb01()} ${cp.checkpoint_id}`;
  return [
    {
      title: cp.legacy_ids.length === 0 ? name : `${name} (${cp.legacy_ids.join(", ")})`,
      url: internalDetailHref(cp.detail_url, locale),
    },
    ...localizedReferences(cp.references, locale),
  ];
};

/** How to check the fix: the command in a shell code block, then the expected result. */
const Verification = ({
  verify,
}: {
  readonly verify: PageCheckpoint["verify"];
}): ReactElement | null =>
  verify.command || verify.expect ? (
    <div className="space-y-2 text-sm" data-verify="">
      <p className="font-semibold">{m.web_verify_the_fix_60d98116()}</p>
      {verify.command && (
        <CodeBlock
          code={verify.command}
          language="plain"
          title={m.web_shell_9250cf07()}
          showLanguage={false}
          className="mb-0"
        />
      )}
      {verify.expect && <p>{m.methodology_expected_expect_e3078f87({ expect: verify.expect })}</p>}
    </div>
  ) : null;

/** Why the checkpoint matters, the fix steps, the check of the fix and the sources, closed by default. */
export const FixDetails = ({
  checkpoint: cp,
  showVerification,
  className,
}: {
  readonly checkpoint: PageCheckpoint;
  /** False when the block around it already shows how to check the fix. */
  readonly showVerification: boolean;
  readonly className?: string | undefined;
}): ReactElement => (
  <details data-fix="" className={className}>
    <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md text-[13px] font-semibold leading-[18px] text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
      {m.web_fix_steps_and_sources_c20379ee()}
      <span
        className="ph-caret-down-bold size-3.5 shrink-0 transition-transform duration-200 [[open]>summary>&]:rotate-180"
        aria-hidden="true"
      />
    </summary>
    <div className="mt-3 space-y-4 text-sm text-base-content">
      {cp.why !== null && <p className="leading-[150%] text-muted">{cp.why}</p>}
      {cp.fix.summary !== "" && cp.fix.summary !== cp.recommendation && (
        <p className="font-semibold leading-[150%]">{cp.fix.summary}</p>
      )}
      {cp.fix.steps.length > 0 && <FixStepList steps={cp.fix.steps.map(stepOf)} />}
      {showVerification && <Verification verify={cp.verify} />}
      <ReferenceList references={references(cp)} />
    </div>
  </details>
);

/**
 * What the scan found, next to the first code example of the fix. The two stand side by side only
 * when the panel is wide enough for both, so the evidence never wraps inside its words.
 */
const Evidence = ({
  text,
  reason,
  code,
}: {
  readonly text: string | null;
  readonly reason: string | null;
  readonly code: { readonly title: string; readonly text: string } | null;
}): ReactElement => (
  <div className="@container min-w-0">
    <div className="flex min-w-0 flex-col gap-[18px] @2xl:flex-row">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold leading-[18px] text-base-content">
          {m.web_evidence_84e5bb7e()}
        </p>
        {text !== null && text !== "" && (
          <p className="mt-1.5 text-sm font-medium leading-[150%] break-words text-base-content">
            {linkify(text)}
          </p>
        )}
        {reason !== null && (
          <p className="mt-1.5 text-sm leading-[150%] text-muted" data-reason="">
            {`${m.web_reason_a1303037()}: ${reason}`}
          </p>
        )}
      </div>
      {code !== null && (
        <CodeLines
          code={code.text}
          className="max-h-60 self-start bg-[#14171e] px-3.5 py-2.5 text-xs @2xl:w-[330px] @2xl:shrink-0"
        />
      )}
    </div>
  </div>
);

const isOpenResult = (status: PageCheckpoint["status"]): boolean =>
  status === "fail" || status === "partial";

/** The evidence and, for a failed or partial checkpoint, the recommendation and the fix. */
export const CheckpointDetail = ({
  checkpoint: cp,
}: {
  readonly checkpoint: PageCheckpoint;
}): ReactElement => {
  const failed = isOpenResult(cp.status);
  return (
    <>
      <Evidence text={cp.details} reason={cp.reason} code={failed ? fixCode(cp) : null} />
      {failed && cp.recommendation !== null ? (
        <div data-checkpoint-fix="" className="space-y-3">
          <p className="text-sm leading-[150%] break-words text-base-content">
            {linkify(cp.recommendation)}
          </p>
          <FixDetails checkpoint={cp} showVerification />
        </div>
      ) : (
        <>
          {cp.why !== null && <p className="text-sm leading-[150%] text-muted">{cp.why}</p>}
          <ReferenceList references={references(cp)} />
        </>
      )}
    </>
  );
};

const pointsOf = (cp: PageCheckpoint): string | null =>
  cp.score !== null && cp.max_score !== null && cp.status !== "skip"
    ? `${cp.score}/${cp.max_score}`
    : null;

/** One checkpoint of the score: its status, its points and, when it opens, its detail. */
export const CheckpointResult = ({
  checkpoint: cp,
  category,
  ...rest
}: Pick<CheckpointRowProps, "open" | "className"> & {
  readonly checkpoint: PageCheckpoint;
  readonly category: string;
}): ReactElement => (
  <CheckpointRow
    id={`cp-${cp.checkpoint_id}`}
    label={cp.name}
    status={cp.status}
    checkpointId={cp.checkpoint_id}
    meta={category}
    points={pointsOf(cp)}
    data-checkpoint={cp.checkpoint_id}
    data-reason-code={cp.reason_code ?? undefined}
    {...rest}
  >
    <CheckpointDetail checkpoint={cp} />
  </CheckpointRow>
);
