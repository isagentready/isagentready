import { m } from "@isagentready/i18n";
import type { CompareResult } from "@isagentready/rankings-page/compare-model";

export const compareScoreSummary = (view: CompareResult): string =>
  m.web_domain_a_scored_score_a_100_0282444d({
    domain_a: view.a.domain,
    score_a: String(view.a.score),
    domain_b: view.b.domain,
    score_b: String(view.b.score),
    methodology: view.methodologyVersion ?? "",
  });
