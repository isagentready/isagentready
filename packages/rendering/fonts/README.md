# Fonts of the rendered outputs

| File | Source | Licence | Use |
| --- | --- | --- | --- |
| `Archivo-Variable.woff2` | Copy of `packages/ui/src/styles/fonts/archivo`, not changed | SIL Open Font License 1.1 | PDF report headings, scores and grades |
| `Archivo-ExtraBold.ttf`, `Archivo-Bold.ttf` | Static instances of the same source file (weight 800 and 700, width 100, Latin subset) | SIL Open Font License 1.1 | OG image: 800 for the domain, the score and the grade, 700 for the step labels and the brand (resvg reads TrueType, not WOFF2) |
| `DMSans-Variable.woff2` | Copy of `packages/ui/src/styles/fonts/dm-sans`, not changed | SIL Open Font License 1.1 | PDF report text |
| `DMSans-Medium.ttf`, `DMSans-Bold.ttf` | Static instances of `DMSans-Variable.woff2` (weight 500 and 700) | SIL Open Font License 1.1 | OG image text |

`tooling/rendering/embed-fonts.ts` writes `src/font-data.ts` from these files. `pnpm install` and `pnpm generate` run it, and the Vite plugin `tooling/fonts/vite-plugin.ts` writes the module again before the tests when it is absent or old. Git ignores `src/font-data.ts`, because it is generated. `NOTICE.md` in the repository root lists each font.

## Archivo files

The source is `Archivo[wdth,wght].ttf` of Google Fonts (<https://github.com/google/fonts/tree/main/ofl/archivo>), SHA-256 `0e094a7d3c7c4c25cf1310c4b30014f1dae9332220b1c2c88f4fa996f0b05053`. The commands keep the Latin subset of Google Fonts, fix the width at 100 and keep the weights 700 to 800 (fontTools 4.60.1 with brotli 1.1.0):

```sh
python -m venv /tmp/fonts && /tmp/fonts/bin/pip install fonttools==4.60.1 brotli==1.1.0
/tmp/fonts/bin/python - <<'PY'
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
latin = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
options = subset.Options()
options.layout_features = ["*"]
options.name_IDs = ["*"]
options.name_languages = ["*"]
options.notdef_outline = True
font = TTFont("Archivo[wdth,wght].ttf")
subsetter = subset.Subsetter(options)
subsetter.populate(unicodes=subset.parse_unicodes(latin))
subsetter.subset(font)
font.save("/tmp/archivo-latin.ttf")
variable = instancer.instantiateVariableFont(TTFont("/tmp/archivo-latin.ttf"), {"wdth": 100, "wght": (700, 800)})
variable.flavor = "woff2"
variable.save("packages/ui/src/styles/fonts/archivo/Archivo-Variable.woff2")
variable.save("packages/rendering/fonts/Archivo-Variable.woff2")
for weight, name in [(700, "Bold"), (800, "ExtraBold")]:
    static = instancer.instantiateVariableFont(TTFont("/tmp/archivo-latin.ttf"), {"wdth": 100, "wght": weight}, updateFontNames=True)
    static.save(f"packages/rendering/fonts/Archivo-{name}.ttf")
PY
node tooling/rendering/embed-fonts.ts
```

A new font file also needs an entry in `ALLOWED_FONT_OBJECTS` (`tooling/fonts/committed-fonts.ts`).

## DM Sans instances

Commands for the TrueType instances (fontTools 4.60.1 with brotli 1.1.0):

```sh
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
