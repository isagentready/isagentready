import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { RadarChart, ScoreGauge, scaleFromGradeBands } from "../src/charts/charts.tsx";

/** The grade bands that a report of methodology 2027-01 publishes. */
const bands202701 = [
  { grade: "A", min_score: 90 },
  { grade: "B", min_score: 75 },
  { grade: "C", min_score: 60 },
  { grade: "D", min_score: 40 },
  { grade: "F", min_score: 0 },
];

const scale = scaleFromGradeBands(bands202701, ["A", "B"], ["C"]);

const configOf = (html: string): unknown => {
  const match = /data-config="([^"]*)"/u.exec(html);
  return JSON.parse((match?.[1] ?? "{}").replaceAll("&quot;", '"'));
};

test("reads the color bands of a 2027-01 report from its grade bands", () => {
  expect(scale.bands).toEqual([
    [75, "green"],
    [60, "orange"],
    [0, "red"],
  ]);
  expect(scale.grades[0]).toEqual([90, "A"]);
});

test("colors a radar value of 70 with the band that the 2027-01 scale gives it", () => {
  const band = scale.bands.find(([minimum]) => 70 >= minimum)?.[1];
  const data = [{ axis: "Access and discovery", value: 70, band }];
  const scaled = configOf(
    renderToStaticMarkup(<RadarChart id="r" ariaLabel="Scores" data={data} />),
  );
  const plain = configOf(
    renderToStaticMarkup(
      <RadarChart id="r" ariaLabel="Scores" data={[{ axis: "Access and discovery", value: 70 }]} />,
    ),
  );
  expect(scaled).toMatchObject({ data: [{ band: "orange" }] });
  expect(plain).toMatchObject({ data: [{ band: "green" }] });
});

test("gives a score of 96 the grade A under the 2027-01 scale, not A+", () => {
  const config = configOf(renderToStaticMarkup(<ScoreGauge id="g" value={96} scale={scale} />));
  expect(config).toMatchObject({ grade: "A", band: "green" });
});
