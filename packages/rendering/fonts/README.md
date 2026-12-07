# Fonts of the rendered outputs

| File | Source | Licence | Use |
| --- | --- | --- | --- |
| `ClashDisplay-Bold.woff2`, `ClashDisplay-Semibold.woff2`, `ClashDisplay-Medium.woff2`, `ClashDisplay-Bold.otf` | Not in this folder. `tooling/fonts/fetch-fonts.ts` downloads the official files from Fontshare to `.cache/fonts/clash-display/` and checks their SHA-256. | ITF Free Font License 2.0 (Indian Type Foundry) | PDF report headings (WOFF2); domain, score and grade of the OG image (OpenType) |
| `DMSans-Variable.woff2` | Copy of `packages/ui/src/styles/fonts/dm-sans`, not changed | SIL Open Font License 1.1 | PDF report text |
| `DMSans-Medium.ttf`, `DMSans-Bold.ttf` | Static instances of `DMSans-Variable.woff2` (weight 500 and 700) | SIL Open Font License 1.1 | OG image text (resvg reads TrueType, not WOFF2) |

`tooling/rendering/embed-fonts.ts` writes `src/font-data.ts` from these files. `pnpm install` runs it, and the Vite plugin `tooling/fonts/vite-plugin.ts` writes the module again before the tests when it is absent or old. Git ignores `src/font-data.ts`, because it holds Clash Display as base64. The ITF licence does not allow redistribution of the font files. `NOTICE.md` in the repository root lists each font.

The OG image uses DM Sans for its text. The OFL allows a static instance of the variable font. The ITF licence does not allow a change or a format conversion of Clash Display, so the PDF uses the official WOFF2 files and the OG image uses the official OpenType file of the archive, each without a change. resvg reads OpenType, not WOFF2.

Commands for the TrueType instances (fontTools 4.60.1 with brotli 1.1.0):

```sh
python -m venv /tmp/fonts && /tmp/fonts/bin/pip install fonttools==4.60.1 brotli==1.1.0
/tmp/fonts/bin/python - <<'PY'
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
for weight, name in [(500, "Medium"), (700, "Bold")]:
    font = TTFont("packages/rendering/fonts/DMSans-Variable.woff2")
    axes = {"wght": weight, "opsz": 14} if "opsz" in [a.axisTag for a in font["fvar"].axes] else {"wght": weight}
    static = instancer.instantiateVariableFont(font, axes)
    static.flavor = None
    static.save(f"packages/rendering/fonts/DMSans-{name}.ttf")
PY
node tooling/rendering/embed-fonts.ts
```
