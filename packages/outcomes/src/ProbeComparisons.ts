import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Str from "effect/String";

const dimensions = [
  "probe_set_version",
  "probe_set_hash",
  "provider",
  "model",
  "locale",
  "probe_key",
  "prompt_sha256",
] as const;
type Identity = Readonly<Record<(typeof dimensions)[number], string>>;
export interface ProbePoint extends Identity {
  readonly observation_id: string;
  readonly batch_id: string;
  readonly observed_at: string;
  readonly status: string;
  readonly position: number | null;
  readonly citation_url: string | null;
}
const identityOf = (p: ProbePoint): Identity => ({
  probe_set_version: p.probe_set_version,
  probe_set_hash: p.probe_set_hash,
  provider: p.provider,
  model: p.model,
  locale: p.locale,
  probe_key: p.probe_key,
  prompt_sha256: p.prompt_sha256,
});
const identityOrder = (a: Identity, b: Identity): number => {
  for (const key of dimensions) {
    const cmp = Order.String(a[key], b[key]);
    if (cmp !== 0) return cmp;
  }
  return 0;
};
interface Neighbors {
  before: ProbePoint | null;
  after: ProbePoint | null;
}
const preferred = (order: number, newer: boolean): boolean => (newer ? order < 0 : order > 0);
const nearest = (
  a: ProbePoint | null,
  b: ProbePoint,
  side: keyof Neighbors,
  across: boolean,
): ProbePoint => {
  if (a === null) return b;
  const time = Order.String(a.observed_at, b.observed_at);
  if (time !== 0) return preferred(time, side === "before") ? b : a;
  const identity = across ? identityOrder(a, b) : 0;
  if (identity !== 0) return identity > 0 ? b : a;
  const id = Order.String(a.observation_id, b.observation_id);
  return preferred(id, !across && side === "before") ? b : a;
};
const comparison = (before: ProbePoint | null, after: ProbePoint | null) => {
  const differences = before && after ? Arr.filter(dimensions, (d) => before[d] !== after[d]) : [];
  const status =
    !before || !after
      ? "insufficient_coverage"
      : differences.length
        ? "version_incompatible"
        : "available";
  return { differences, status } as const;
};
const descriptions = (day: string, points: ReadonlyArray<ProbePoint>) => {
  const groups = new Map<string, { identity: Identity; neighbors: Neighbors }>();
  const byProbe = new Map<string, Neighbors>();
  for (const p of points) {
    const identity = identityOf(p);
    const key = Arr.join(
      Arr.map(dimensions, (d) => `${p[d].length}:${p[d]}`),
      "",
    );
    const g = groups.get(key) ?? { identity, neighbors: { before: null, after: null } };
    groups.set(key, g);
    const date = Str.slice(0, 10)(p.observed_at);
    if (date === day) continue;
    const side = date < day ? "before" : "after";
    const common = byProbe.get(p.probe_key) ?? { before: null, after: null };
    common[side] = nearest(common[side], p, side, true);
    byProbe.set(p.probe_key, common);
    g.neighbors[side] = nearest(g.neighbors[side], p, side, false);
  }
  return Arr.map(
    [...groups.values()].sort((a, b) => identityOrder(a.identity, b.identity)),
    ({ identity, neighbors }) => {
      const candidates = byProbe.get(identity.probe_key);
      const before = neighbors.before ?? (neighbors.after ? (candidates?.before ?? null) : null);
      const after = neighbors.after ?? (neighbors.before ? (candidates?.after ?? null) : null);
      const { differences, status } = comparison(before, after);
      return {
        probe_key: identity.probe_key,
        identity,
        status,
        experimental: true,
        included_in_score: false,
        causal_claim: false,
        result: {
          analysis_version: "1",
          interpretation: "observed_association_only",
          causal_claim: false,
          before,
          after,
          incompatible_dimensions: differences,
          limitations: [
            "This is a descriptive provider observation and does not establish that an intervention caused a change.",
          ],
        },
      } as const;
    },
  );
};
export const describeDiscoverability = (
  day: string,
  points: ReadonlyArray<ProbePoint>,
): ReturnType<typeof descriptions> => descriptions(day, points);
