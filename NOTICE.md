# Notice: fonts

The code of this repository has the AGPL-3.0 licence (`LICENSE`). The fonts have their own licences.

| Font | Licence | Source | In the repository |
| --- | --- | --- | --- |
| DM Sans (variable, roman and italic; static TrueType instances of weight 500 and 700) | SIL Open Font License 1.1 | Copyright 2014 The DM Sans Project Authors, <https://github.com/googlefonts/dm-fonts> | Yes: `packages/ui/src/styles/fonts/dm-sans/`, `packages/rendering/fonts/` |
| JetBrains Mono (variable) | SIL Open Font License 1.1 | Copyright 2020 The JetBrains Mono Project Authors, <https://github.com/JetBrains/JetBrainsMono> | Yes: `packages/ui/src/styles/fonts/jetbrains-mono/` |
| Clash Display (Regular, Medium, Semibold, Bold; Bold also as the official OpenType file) | ITF Free Font License 2.0 (Indian Type Foundry) | Fontshare, <https://www.fontshare.com/fonts/clash-display> | No. See below. |

## Clash Display

The ITF Free Font License does not allow redistribution of the font files through a repository. The repository therefore holds only the SHA-256 of each file (`tooling/fonts/clash-display.ts`).

`pnpm install` runs `tooling/fonts/fetch-fonts.ts`. The script downloads the official archive from Fontshare one time, checks each file against its SHA-256, and writes the files to `.cache/fonts/clash-display/`. Git ignores that folder. When you use this code for your own site, you get your own copy of the font from Fontshare, and the licence applies to you.

The licence allows the uses of the product: a web font on the own website, and an embedded font in a PDF document. See `docs/architecture/rendering.md`, section "Fonts".
