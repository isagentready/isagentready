import type { ReactElement } from "react";
import { LetterGrade } from "../../src/atoms/letter-grade.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Letter Grade",
  component: LetterGrade,
  parameters: {
    docs: {
      description: { component: "Letter grade display with tinted background, ring, and glow." },
    },
  },
};

export const AllGrades = group(0, (): ReactElement => (
  <>
    <LetterGrade id="letter-grade-all-grades-a-plus" grade="A+" />
    <LetterGrade id="letter-grade-all-grades-a" grade="A" />
    <LetterGrade id="letter-grade-all-grades-b-plus" grade="B+" />
    <LetterGrade id="letter-grade-all-grades-b" grade="B" />
    <LetterGrade id="letter-grade-all-grades-c-plus" grade="C+" />
    <LetterGrade id="letter-grade-all-grades-c" grade="C" />
    <LetterGrade id="letter-grade-all-grades-d" grade="D" />
    <LetterGrade id="letter-grade-all-grades-f" grade="F" />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <LetterGrade id="letter-grade-sizes-small" grade="A+" size="sm" />
    <LetterGrade id="letter-grade-sizes-medium" grade="A+" size="md" />
    <LetterGrade id="letter-grade-sizes-large" grade="A+" size="lg" />
  </>
));

export const WithScore = group(2, (): ReactElement => (
  <>
    <LetterGrade id="letter-grade-with-score-score-green" grade="A+" score={92} band="green" />
    <LetterGrade id="letter-grade-with-score-score-orange" grade="C" score={55} band="orange" />
    <LetterGrade id="letter-grade-with-score-score-red" grade="D" score={28} band="red" />
    <LetterGrade
      id="letter-grade-with-score-score-horizontal"
      grade="A"
      orientation="horizontal"
      score={85}
      band="green"
    />
  </>
));
