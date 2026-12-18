/**
 * The OG image of a report 4.0 (methodology 2027-01): the Grade Panel layout
 * of `og-panel.ts` with the four steps of the agent (Get in, Find, Read, Act).
 *
 * Every value comes from `reportV4Model`, which bounds and cleans the text.
 */
import * as Arr from "effect/Array";
import { panelCardSvg, type PanelResult, type PanelStep } from "./og-panel.ts";
import {
  type JourneyStep,
  journeySteps,
  type ReportV4Model,
  unscoredHeading,
} from "./report-v4-model.ts";
import type { RenderTexts } from "./texts.ts";

const gateStep = (model: ReportV4Model, texts: RenderTexts): PanelStep => {
  const label = texts.v4.stepLabel.get_in;
  switch (model.gate.passed) {
    case true:
      return { label, value: texts.ogCard.yes, tone: "high" };
    case false:
      return { label, value: texts.ogCard.no, tone: "low" };
    case null:
      return { label, value: texts.ogCard.unknown, tone: "none" };
  }
};

/** A step shows its lowest score, the same category that gives the step its tone. */
const stepValueText = (step: JourneyStep, texts: RenderTexts): string => {
  if (step.categories.length === 0) {
    return texts.notAvailable;
  }
  const percentages = Arr.flatMap(step.categories, (category) =>
    category.percentage === null ? [] : [category.percentage],
  );
  return Arr.isArrayNonEmpty(percentages) ? String(Math.min(...percentages)) : texts.ogCard.unknown;
};

const steps = (model: ReportV4Model, texts: RenderTexts): ReadonlyArray<PanelStep> => [
  gateStep(model, texts),
  ...Arr.map(journeySteps(model), (step) => ({
    label: texts.v4.stepLabel[step.id],
    value: stepValueText(step, texts),
    tone: step.tone,
  })),
];

/** The result and the caption of the grade panel. */
const resultOf = (
  model: ReportV4Model,
  texts: RenderTexts,
): { readonly result: PanelResult; readonly caption: ReadonlyArray<string> } => {
  const { outcome, headline } = model;
  switch (outcome._tag) {
    case "Scored":
      return {
        result: { _tag: "Score", score: outcome.score },
        caption:
          headline._tag === "Category" ? [`${headline.label},`, texts.outOf100] : [texts.outOf100],
      };
    case "NotMeasurable":
      return {
        result: { _tag: "Words", text: texts.notMeasurable },
        caption: [texts.v4.accessShort[outcome.reason]],
      };
    case "Incomplete":
      return {
        result: { _tag: "Words", text: unscoredHeading(model, texts) },
        caption: [
          headline._tag === "Category" && headline.unscored !== null
            ? headline.label
            : texts.ogCard.scanUnfinished,
        ],
      };
  }
};

/** The SVG of the OG image of a report 4.0. */
export const ogCardV4 = (model: ReportV4Model, texts: RenderTexts): string => {
  const scored = model.outcome._tag === "Scored";
  return panelCardSvg({
    brand: model.headline._tag === "Category" ? "WebMCP Audit" : "IsAgentReady.com",
    domain: model.domain,
    detail: { _tag: "Steps", steps: steps(model, texts) },
    tone: scored ? model.tone : "none",
    grade: scored ? texts.grade(model.outcome.grade) : texts.ogCard.noGrade,
    ...resultOf(model, texts),
  });
};
