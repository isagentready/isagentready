/**
 * The type guards of the view models that the API Worker sends for the pages. Server code only:
 * the guards use the Effect schemas of the view model packages, and the browser bundle imports no
 * Effect.
 */
import { BenchmarkView } from "@isagentready/rankings-page/benchmark-model";
import { CompareView } from "@isagentready/rankings-page/compare-model";
import { HomeView, RankingsView, UnrankedView } from "@isagentready/rankings-page/model";
import * as Schema from "effect/Schema";

export const isRankingsView = Schema.is(Schema.Union([RankingsView, UnrankedView]));

export const isHomeView = Schema.is(HomeView);

export const isCompareView = Schema.is(CompareView);

export const isBenchmarkView = Schema.is(BenchmarkView);
