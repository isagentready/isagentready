/**
 * Synthetic ranked websites for the rankings tests of the stack lane. The
 * seed is one extra D1 migration after the product migrations, so the rows
 * pass through the triggers of the ranking projection and of the read model
 * (0002, 0009), as a scan completion does.
 *
 * The data holds no real site. Four domains are hostile on purpose: markup,
 * a right-to-left override, LIKE wildcards and a very long name. The domain
 * validation of the scan API never stores such a domain; the rows check that
 * the pages render stored text as text.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Str from "effect/String";

/** The number of ordinary ranked websites: three pages of 25. */
export const ORDINARY_SITES = 60;

export const HOSTILE_DOMAINS = [
  '<script>alert("x")</script>.example',
  "evil\u202Emoc.example",
  "100%_off.example",
  `${Str.repeat(230)("a")}.example`,
] as const;

/** The categories with two checkpoints each, by the legacy checkpoint ids of the catalog. */
const categories: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["discovery", ["1.1", "1.2"]],
  ["structured_data", ["2.1", "2.2"]],
  ["semantics", ["3.1", "3.2"]],
  ["agent_protocols", ["4.1", "4.2"]],
  ["security", ["5.1", "5.3"]],
];

const quote = (value: string): string => `'${Str.replaceAll("'", "''")(value)}'`;

const uuid = (kind: number, index: number): string =>
  `0000000${kind}-0000-4000-8000-${Str.padStart(12, "0")(index.toString(16))}`;

export const ordinaryDomain = (index: number): string =>
  `site-${Str.padStart(2, "0")(String(index))}.example`;

/** The score of an ordinary site: a spread over 0 to 100 without a tie. */
export const ordinaryScore = (index: number): number => (index * 37) % 101;

/** The industry of a site: Finance, News or none. */
export const ordinaryIndustry = (index: number): string | null =>
  index % 4 === 0 ? "Finance" : index % 4 === 1 ? "News" : null;

const BASE_TIME = 1_790_000_000_000;

/** The grade bands of the current methodology: the lowest score of each grade. */
const bands: ReadonlyArray<readonly [number, string]> = [
  [90, "A"],
  [75, "B"],
  [60, "C"],
  [40, "D"],
];

const letterGrade = (score: number): string =>
  Option.getOrElse(
    Option.map(
      Arr.findFirst(bands, ([minimum]) => score >= minimum),
      ([, grade]) => grade,
    ),
    () => "F",
  );

const headlineWeights: ReadonlyArray<readonly [string, number]> = [
  ["access_discovery", 35],
  ["readable_content", 35],
  ["interaction", 15],
  ["agent_interfaces", 15],
];

const siteStatements = (
  index: number,
  domain: string,
  score: number,
  industry: string | null,
): ReadonlyArray<string> => {
  const website = uuid(1, index);
  const scan = uuid(2, index);
  const at = BASE_TIME + index * 60_000;
  const grade = letterGrade(score);
  const headlineCategories = Arr.map(
    headlineWeights,
    ([id, weight], position) =>
      `json_object('id', ${quote(id)}, 'percentage', ${(score + position * 7) % 101}, 'weight', ${weight})`,
  );
  const headline = `json_object('status', 'scored', 'reason', NULL, 'categories', json_array(${Arr.join(headlineCategories, ", ")}))`;
  return [
    `INSERT INTO websites (id, url, domain, category, inserted_at, updated_at) VALUES (${quote(website)}, ${quote(`https://${domain}/`)}, ${quote(domain)}, ${industry === null ? "NULL" : quote(industry)}, ${at}, ${at});`,
    `INSERT INTO scans (id, website_id, status, methodology_version, inserted_at, updated_at, started_at) VALUES (${quote(scan)}, ${quote(website)}, 'running', '2027-01', ${at}, ${at}, ${at});`,
    ...Arr.flatMap(categories, ([category, checkpoints], position) => [
      `INSERT INTO scan_categories (scan_id, category, score, max_score, weight) VALUES (${quote(scan)}, '${category}', ${(score + position * 7) % 21}, 20, 20);`,
      ...Arr.map(
        checkpoints,
        (id, offset) =>
          `INSERT INTO scan_checkpoints (scan_id, checkpoint_id, category, status, score, max_score) VALUES (${quote(scan)}, '${id}', '${category}', '${offset === 0 ? "fail" : "pass"}', ${offset === 0 ? 0 : 10}, 10);`,
      ),
    ]),
    `UPDATE scans SET status = 'completed', overall_score = ${score}, letter_grade = '${grade}', ranking_overall_score = ${score}, ranking_letter_grade = '${grade}', ranking_headline = ${headline}, ranking_projection_version = 3, completed_at = ${at + 10_000}, updated_at = ${at + 10_000}, document_sha256 = zeroblob(32) WHERE id = ${quote(scan)};`,
  ];
};

/** The SQL of the seed migration. */
const rankingsSeedSql = (): string =>
  Arr.join(
    [
      "-- Synthetic ranked websites of the stack lane. Not a migration of the product.",
      ...Arr.flatMap(Arr.range(1, ORDINARY_SITES), (index) =>
        siteStatements(index, ordinaryDomain(index), ordinaryScore(index), ordinaryIndustry(index)),
      ),
      ...Arr.flatMap(HOSTILE_DOMAINS, (domain, offset) =>
        siteStatements(100 + offset, domain, 55 + offset, null),
      ),
      ...Arr.flatMap(["blocked-list.example", "historical-list.example"], (domain, position) => {
        const website = quote(uuid(1, 301 + position));
        const scan = quote(uuid(2, 301 + position));
        const result =
          position === 0
            ? "'2027-01', NULL, NULL, 3, json_object('status', 'not_measurable', 'reason', 'access_challenge', 'categories', json_array())"
            : "'2026-10-30', 70, 'B', 2, NULL";
        return [
          `INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES (${website}, ${quote(`https://${domain}/`)}, ${quote(domain)}, ${BASE_TIME}, ${BASE_TIME});`,
          `INSERT INTO scans (id, website_id, status, inserted_at, updated_at, completed_at, document_sha256, methodology_version, ranking_overall_score, ranking_letter_grade, ranking_projection_version, ranking_headline) VALUES (${scan}, ${website}, 'completed', ${BASE_TIME}, ${BASE_TIME}, ${BASE_TIME}, zeroblob(32), ${result});`,
        ];
      }),
      `INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES ('${uuid(1, 999)}', 'https://unranked.example/', 'unranked.example', ${BASE_TIME}, ${BASE_TIME});`,
    ],
    "\n",
  );

/**
 * Writes the product migrations and the seed migration to a new directory and returns it. The
 * stack reads the directory from `D1_MIGRATIONS_DIR`, which only a test lane may set.
 */
export const writeSeededMigrations = (
  root: string,
): Effect.Effect<string, unknown, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = yield* fs.makeTempDirectory({ prefix: "rankings-seed-" });
    const source = path.join(root, "packages", "db", "migrations");
    const names = Arr.sort(
      Arr.filter(yield* fs.readDirectory(source), Str.endsWith(".sql")),
      Order.String,
    );
    yield* Effect.forEach(names, (name) =>
      fs.copyFile(path.join(source, name), path.join(target, name)),
    );
    yield* fs.writeFileString(path.join(target, "9000_rankings_seed.sql"), rankingsSeedSql());
    return target;
  });
