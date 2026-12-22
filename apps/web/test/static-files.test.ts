import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { checkpointIndex202701, indexEnd, indexStart } from "../scripts/checkpoint-index.ts";
import { SHARE_IMAGE_PATH } from "@isagentready/rendering/keys";
import { ownedFiles, phoenixFiles, shareImages, staticFiles } from "../scripts/static-files.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

describe("static files", () => {
  const isPublicExport = existsSync(join(root, ".public-export"));

  it.skipIf(isPublicExport).each(phoenixFiles)("%s equals the Phoenix file", (file) => {
    const copy = readFileSync(join(root, "apps/web/public", file));
    const source = readFileSync(join(root, "priv/static", file));
    expect(copy.equals(source)).toBe(true);
  });

  it.each(ownedFiles)("%s describes the methodology of new scans", (file) => {
    const text = readFileSync(join(root, "apps/web/public", file), "utf8");
    expect(text).toContain(`Methodology version: ${currentMethodologyVersion}`);
    expect(text).toContain("4 weighted categories");
    expect(text).toContain("F (0-39), D (40-59), C (60-74), B (75-89), A (90-100)");
    expect(text).not.toMatch(/A\+|\(30%\)|5 categories|stable-core headline/u);
  });

  it.each(ownedFiles)("%s names the endpoints and the tools of a page scan that exist", (file) => {
    const text = readFileSync(join(root, "apps/web/public", file), "utf8");
    const contract = readFileSync(join(root, "apps/api/contract/page-scans.json"), "utf8");
    const tools = readFileSync(join(root, "apps/api/src/mcp/pageTools.ts"), "utf8");
    for (const path of ["/api/v2/page-scans", "/api/v2/page-scans/latest"]) {
      expect(text).toContain(path);
      expect(contract).toContain(`"${path}"`);
    }
    for (const tool of ["scan_page", "get_page_results"]) {
      expect(text).toContain(tool);
      expect(tools).toContain(tool);
    }
    // The page score is not public.
    expect(text).not.toMatch(/page_score|page score/iu);
  });

  it("lists the checkpoints of the methodology of new scans in the index of llms-full.txt", () => {
    const text = readFileSync(join(root, "apps/web/public/llms-full.txt"), "utf8");
    const start = text.indexOf(indexStart);
    const end = text.indexOf(indexEnd);
    expect(start).toBeGreaterThan(-1);
    expect(text.slice(start + indexStart.length + 1, end - 1)).toBe(checkpointIndex202701());
    expect(text).not.toContain("2026-10-30");
  });

  it("has the default share image of each site", () => {
    expect(shareImages.map((file) => `/${file}`)).toEqual(Object.values(SHARE_IMAGE_PATH));
  });

  it.each(shareImages)("%s has 2400 by 1260 pixels", (file) => {
    const png = readFileSync(join(root, "apps/web/public", file));
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
      width: 2400,
      height: 1260,
    });
  });

  // A copy that Git ignores exists only in the checkout that ran the sync script.
  it("keeps no copy out of Git", () => {
    const result = spawnSync(
      "git",
      ["check-ignore", "--no-index", ...staticFiles.map((file) => `apps/web/public/${file}`)],
      { cwd: root, encoding: "utf8" },
    );
    expect(result.stdout).toBe("");
    expect(result.status).toBe(1);
  });
});
