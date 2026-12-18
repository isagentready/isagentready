# Notice: fonts

The code of this repository has the AGPL-3.0 licence (`LICENSE`). The fonts have their own licences.

| Font | Licence | Source | In the repository |
| --- | --- | --- | --- |
| DM Sans (variable, roman and italic; static TrueType instances of weight 500 and 700) | SIL Open Font License 1.1 | Copyright 2014 The DM Sans Project Authors, <https://github.com/googlefonts/dm-fonts> | Yes: `packages/ui/src/styles/fonts/dm-sans/`, `packages/rendering/fonts/` |
| JetBrains Mono (variable, weight 400 to 600, Latin subset) | SIL Open Font License 1.1 | Copyright 2020 The JetBrains Mono Project Authors, <https://github.com/JetBrains/JetBrainsMono> | Yes: `packages/ui/src/styles/fonts/jetbrains-mono/` |
| Archivo (variable, weight 700 to 800, Latin subset; static TrueType instances of weight 700 and 800) | SIL Open Font License 1.1 | Copyright 2020 The Archivo Project Authors, <https://github.com/Omnibus-Type/Archivo> | Yes: `packages/ui/src/styles/fonts/archivo/`, `packages/rendering/fonts/` |

The licence text of Archivo is in `packages/ui/src/styles/fonts/archivo/OFL.txt`. `packages/rendering/fonts/README.md` gives the source file and the commands that make the subset and the static instance. The OFL allows a subset and a static instance. The files keep the name "Archivo", which is not a Reserved Font Name of the licence.

## Clash Display (Elixir code only)

The Elixir application in `priv/static/fonts/clash-display/` still holds Clash Display (ITF Free Font License 2.0, Indian Type Foundry). That copy goes with the Elixir code in phase 12 of the migration plan. The TypeScript code does not use Clash Display, and the public repository does not hold it.
