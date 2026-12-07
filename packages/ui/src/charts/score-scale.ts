/** The score classification of the chart behaviours. The server sends the bands in the config. */

type ScoreBandName = "green" | "orange" | "red";

const scoreBandTokens: Readonly<Record<ScoreBandName, string>> = {
  green: "color-success",
  orange: "color-warning",
  red: "color-error",
};

const isBand = (band: string | null | undefined): band is ScoreBandName =>
  band === "green" || band === "orange" || band === "red";

/** The color of a score band from its theme token, or null for an unknown band. */
export const scoreBandColor = (
  band: string | null | undefined,
  readToken: (token: string) => string,
): string | null => (isBand(band) ? readToken(scoreBandTokens[band]) : null);

/** The value of the first step whose minimum the score reaches, highest step first. */
export const classifyScore = <T>(
  score: number,
  steps: ReadonlyArray<readonly [number, T]> | null | undefined,
): T | null => {
  if (steps === null || steps === undefined || !Number.isFinite(score)) {
    return null;
  }
  return steps.find(([minimum]) => score >= minimum)?.[1] ?? null;
};

type GaugeSegment = {
  readonly value: number;
  readonly max?: number | undefined;
  readonly weight?: number | undefined;
};

const segmentRatio = (segment: GaugeSegment): number => segment.value / (segment.max || 100);

/** The weighted mean of the segment scores, from 0 to 100. Without weights, the plain mean. */
const weightedSegmentScore = (segments: ReadonlyArray<GaugeSegment>): number => {
  if (segments.length === 0) {
    return 0;
  }
  if (!segments.some((segment) => segment.weight !== undefined)) {
    return Math.round(
      segments.reduce((sum, segment) => sum + segmentRatio(segment) * 100, 0) / segments.length,
    );
  }
  const totalWeight = segments.reduce((sum, segment) => sum + (segment.weight ?? 0), 0);
  if (totalWeight <= 0) {
    return 0;
  }
  const weighted = segments.reduce(
    (sum, segment) => sum + segmentRatio(segment) * (segment.weight ?? 0),
    0,
  );
  return Math.round((weighted / totalWeight) * 100);
};

type ScoreScale = {
  readonly grades?: ReadonlyArray<readonly [number, string]>;
  readonly bands?: ReadonlyArray<readonly [number, string]>;
};

export type GaugeScoreConfig = {
  readonly segments?: ReadonlyArray<GaugeSegment>;
  readonly overallScore?: number | null | undefined;
  readonly grade?: string | null | undefined;
  readonly band?: string | null | undefined;
  readonly scale?: ScoreScale | undefined;
};

/** The stored score of the gauge, or a weighted mean of the segments with the grade and band of the scale. */
export const resolveGaugeScore = (
  config: GaugeScoreConfig,
): { readonly score: number; readonly grade: string | null; readonly band: string | null } => {
  const { segments = [], overallScore, grade = null, band = null, scale } = config;
  if (typeof overallScore === "number" && Number.isFinite(overallScore)) {
    return { score: overallScore, grade, band };
  }
  const score = weightedSegmentScore(segments);
  return {
    score,
    grade: classifyScore(score, scale?.grades),
    band: classifyScore(score, scale?.bands),
  };
};
