/**
 * Shared route loader helpers for `/:locale/research/state-of-agent-ready-web`
 * and `/:locale/research/state-of-agent-ready-web/:version`.
 */
import { notFound } from "@tanstack/react-router";
import { loadBenchmark, type BenchmarkLoad } from "../server/benchmark-page.ts";

export const benchmarkLoader = async (input: {
  readonly locale: string;
  readonly version: string | null;
}): Promise<BenchmarkLoad | ReturnType<typeof notFound>> => {
  const load = await loadBenchmark({
    data: {
      locale: input.locale === "nl" ? "nl" : "en",
      version: input.version,
    },
  });
  if (load.kind === "not-found") {
    return notFound();
  }
  return load;
};

const isLoad = (value: unknown): value is BenchmarkLoad =>
  typeof value === "object" && value !== null && "kind" in value;

export const benchmarkLoadOf = (loaded: unknown): BenchmarkLoad | undefined =>
  isLoad(loaded) ? loaded : undefined;
