import { m } from "@isagentready/i18n";

const words: Readonly<Record<string, () => string>> = {
  A: m.web_agent_ready_5a428846,
  B: m.web_strong_c70de34c,
  C: m.web_developing_9c26a914,
  D: m.web_emerging_262e902d,
  F: m.web_at_risk_7086c6d9,
};

/** The word for a letter grade, for example "Developing" for a C. Each page uses the same word. */
export const gradeWord = (grade: string | null): string | null =>
  grade === null ? null : (words[grade.slice(0, 1)]?.() ?? null);
