# AI Search Signals: framing & citation-claim cleanup

**Status:** proposed (awaiting sign-off)
**Date:** 2026-06-09
**Trigger:** Ahrefs 2026 controlled study (1,885 pages adding JSON-LD vs 4,000 controls) found schema markup produces no measurable lift in AI-search citations (AI Overviews -4.6%, AI Mode +2.4%, ChatGPT +2.2%, the last two indistinguishable from noise). Our scanner copy made several specific "schema gets you cited" multiplier claims that this study contradicts or that have no defensible source.

## Principle

We measure **agent readiness**, not citation optimization. Structured data's defensible value is:

1. **Parseability for agents:** typed, unambiguous entities and Q&A pairs an agent can extract without inferring from prose.
2. **Rich results via the search index** (Google/Bing), which indirectly feed AI-search products.

Schema's value is **indirect** (search-index pipelines) and **structural** (parseability), not a direct citation lever. Two sources back this and are added to the in-UI references:

- Ahrefs, *We Tracked 1,885 Pages Adding Schema. AI Citations Barely Moved.* (2026): https://ahrefs.com/blog/schema-ai-citations/
- searchVIU (2025): during direct retrieval, ChatGPT/Claude/Perplexity/Gemini/AI Mode extract only visible HTML; JSON-LD, Microdata and RDFa are ignored. https://www.searchviu.com/en/schema-markup-and-ai-in-2025-what-chatgpt-claude-perplexity-gemini-really-see/

The Ahrefs caveat is itself a positioning asset: for pages not yet seen by AI systems, schema may still help them get crawled, parsed and indexed in the first place.

## Source-verification verdict (treatment: keep a number only if it has a real, defensible source)

| Claim | Where | Source found | Verdict |
|---|---|---|---|
| "73% higher selection rate in Google AI Overviews" | 2.1 | Wellows (single vendor, observational, not Google) | **Drop** - contradicted by Ahrefs (stronger, controlled) |
| "8x more likely to be cited by ChatGPT" (FAQPage) | 2.7 (x3) | none found anywhere | **Drop** - unsourced |
| "96% of AI Overview citations from strong E-E-A-T" | 2.8 (x4) | Wellows (single vendor, correlation) | **Drop number, keep qualitative** |
| "expert content 3.2x more likely cited" | 2.8 | none for authorship (3.2x is the freshness figure) | **Drop** - misattributed |
| "3.2x more citations for content < 30 days" | discovery freshness | GrowByData/ConvertMate, no methodology, inconsistent attribution | **Drop number, keep qualitative** |
| "67% more citations within 3 months" | discovery freshness | none found | **Drop** - unsourced |
| "78.4% of question citations from headings; 3M responses" | semantics question-headings | **Kevin Indig / Growth Memo** (3M responses, 30M citations, 18,012 verified) | **Keep + cite + reword** (current copy misstates it) |
| "up to 80% token saving" (markdown negotiation) | discovery content-negotiation | technical estimate, hedged | **Keep**, only remove em-dash |

Note on the Indig figure: the study finding is "among citations tied to questions, 78.4% came from headings (AI treats H2s as prompts)". Our copy renders it as "question-based H2 headings are 78.4% more likely to be cited", which is a misreading. We keep the figure but reword to match the study, and add the citation.

## String changes

### `lib/isagentready/scanning/checkers/structured_data_checker.ex`

**@moduledoc (lines ~5-11)**
- Before: "...These signals improve your visibility in AI-powered search engines (ChatGPT, Perplexity, AI Overviews) through their search index pipelines. Note: LLM crawlers do not parse JSON-LD directly during page retrieval - the benefit is indirect, via search engine indexing."
- After: "...These signals make your entities, relationships, and Q&A content unambiguously machine-readable, so agents can extract facts without guessing and search indexes can build rich results. Note: AI crawlers do not parse JSON-LD during direct page retrieval (searchVIU, 2025), and a controlled study found schema alone produces no measurable lift in AI-search citations (Ahrefs, 2026). The benefit is indirect (via search-index pipelines) and structural (parseability for agents, eligibility for rich results)."

**2.1 recommendation (line ~161)**
- Before: "...describing your organization or page content. Schema markup provides a 73% higher selection rate in Google AI Overviews."
- After: "...describing your organization or page content. This gives agents an unambiguous, machine-readable description of your page and makes it eligible for rich results in search."

**2.3 why (line ~360)**
- Before: "Certain schema types (Article, Product, FAQPage, etc.) trigger rich results in Google and are used by AI search engines like Perplexity and ChatGPT to generate citations and structured answers."
- After: "Certain schema types (Article, Product, FAQPage, etc.) trigger rich results in Google and Bing and give agents typed, unambiguous entities to extract instead of inferring from prose. Their effect on AI-search citations is indirect, via the search indexes that feed products like ChatGPT and Perplexity."

**2.3 recommendation (line ~387)**
- Before: "...like Article, Product, ... or VideoObject to improve visibility in AI-powered search results."
- After: "...like Article, Product, ... or VideoObject so agents and search engines can identify your content type and extract structured facts reliably."

**2.7 why (line ~955)**
- Before: "FAQPage schema is one of the strongest structured data signals for AI citation. Research shows websites with FAQPage schema are 8x more likely to appear in ChatGPT search results compared to those without it."
- After: "FAQPage schema exposes your questions and answers as discrete, machine-readable Q&A pairs, so an agent can lift a direct answer without parsing it out of prose, and the page stays eligible for FAQ rich results in search."

**2.7 details/fail (line ~1001)**
- Before: "No FAQPage schema found. Sites with FAQPage schema are 8x more likely to be cited by ChatGPT."
- After: "No FAQPage schema found. Without it, agents have to infer question/answer pairs from your prose instead of reading them directly."

**2.7 recommendation (line ~1003)**
- Before: "Add FAQPage structured data with Question/Answer pairs ... Pages with FAQPage schema are 8x more likely to be cited by ChatGPT, making this one of the highest-ROI structured data investments for AI visibility."
- After: "Add FAQPage structured data with Question/Answer pairs covering common queries about your product or service, so agents can extract direct answers and the page qualifies for FAQ rich results."

**2.8 why (line ~1058)** (drives all four 2.8 `why` instances)
- Before: "Author attribution is a key E-E-A-T signal. Google reports 96% of AI Overview citations come from sources with strong E-E-A-T, and expert-authored content is 3.2x more likely to be cited than generic staff-written content."
- After: "Author attribution gives agents and search engines a clear, machine-readable signal of who stands behind the content and links it to a known entity. This supports trust and provenance (E-E-A-T) and lets systems attribute the content to its author."

**2.8 pass details (line ~1118)**
- Before: "Author attribution found in structured data (Person/Organization with name). This is the strongest E-E-A-T signal for AI citation."
- After: "Author attribution found in structured data (Person/Organization with name). This is the strongest machine-readable E-E-A-T and provenance signal."

**2.8 meta recommendation (line ~1135)** (also removes an em-dash)
- Before: "Upgrade to JSON-LD author attribution by adding an \"author\" property with @type \"Person\" to your Article or BlogPosting schema. 96% of Google AI Overview sources show strong E-E-A-T signals - structured authorship connects you to the knowledge graph."
- After: "Upgrade to JSON-LD author attribution by adding an \"author\" property with @type \"Person\" to your Article or BlogPosting schema. Structured authorship connects your content to a known entity and is parsed more reliably than meta tags."

**2.8 rel recommendation (line ~1151)** (also removes an em-dash)
- Before: "Add JSON-LD author attribution with @type \"Person\" including name and url. 96% of AI Overview sources demonstrate E-E-A-T authority - structured data is more reliably parsed by AI systems than link-based attribution."
- After: "Add JSON-LD author attribution with @type \"Person\" including name and url. Structured data is parsed more reliably by agents and search engines than link-based attribution."

**2.8 fail details (line ~1165)**
- Before: "No author attribution found. 96% of Google AI Overview citations come from sources with strong E-E-A-T signals including clear authorship."
- After: "No author attribution found. Agents and search engines cannot tell who stands behind this content or link it to a known author entity."

**2.8 fail recommendation (line ~1167)**
- Before: "Add author information using JSON-LD (preferred), <meta name=\"author\">, or <a rel=\"author\">. Expert authorship is 3.2x more likely to earn AI citations."
- After: "Add author information using JSON-LD (preferred), <meta name=\"author\">, or <a rel=\"author\">. Clear authorship is a trust and provenance signal for agents and search engines."

### `lib/isagentready/scanning/checkers/discovery_checker.ex`

**@freshness_why (line ~1099)**
- Before: "AI systems strongly prefer recent content. ChatGPT gives 3.2x more citations to content updated within 30 days. Clear date signals (dateModified, article:modified_time) help AI determine your content's recency."
- After: "AI systems prefer recent content, and several engines surface newer pages more often. Clear date signals (dateModified, article:modified_time) help AI determine your content's recency."

**freshness :partial recommendation (line ~1151)**
- Before: "Add a dateModified property to your JSON-LD structured data or an article:modified_time meta tag. Content with explicit modification dates gets 3.2x more AI citations."
- After: "Add a dateModified property to your JSON-LD structured data or an article:modified_time meta tag, so AI systems can read when the content was last updated."

**freshness :fail recommendation (line ~1154)**
- Before: "Add content date signals so AI systems can assess freshness. Use dateModified in JSON-LD, <meta property=\"article:modified_time\">, or at minimum ensure your server sends a Last-Modified header. Content updated within 3 months averages 67% more AI citations."
- After: "Add content date signals so AI systems can assess freshness. Use dateModified in JSON-LD, <meta property=\"article:modified_time\">, or at minimum ensure your server sends a Last-Modified header."

**@content_negotiation_why (line ~792)** (keep claim, remove em-dash only)
- Before: "...without HTML parsing overhead - saving up to 80% of tokens while preserving headings, links, and emphasis." (em-dash in source)
- After: "...without HTML parsing overhead, saving up to 80% of tokens while preserving headings, links, and emphasis."

### `lib/isagentready/scanning/checkers/semantics_checker.ex` (keep figure, reword to match study, add citation)

**@question_heading_why (line ~148)**
- Before: "Question-based H2 headings dramatically improve AI citation likelihood. Research on 3M ChatGPT responses shows 78.4% of citations tied to questions came from H2 headings, and conversational Q&A format doubles overall citation rates."
- After: "AI systems often treat an H2 as a prompt and the paragraph beneath it as the answer. A study of 3M ChatGPT responses found that, among citations tied to questions, 78.4% came from headings, and cited content was about twice as likely to contain a question mark (Kevin Indig / Growth Memo)."

**line ~885 recommendation** (also removes an em-dash)
- Before: "Add H2 headings to structure your content. Use question-based H2s (e.g. \"How does X work?\") - 78.4% of ChatGPT-cited pages use question-based headings."
- After: "Add H2 headings to structure your content. Use question-based H2s (e.g. \"How does X work?\"): in cited content, 78.4% of question-related citations came from headings (Kevin Indig / Growth Memo)."

**line ~921 details**
- Before: "None of the %{total_h2} H2 headings use question format. Question-based H2 headings are 78.4% more likely to be cited by ChatGPT."
- After: "None of the %{total_h2} H2 headings use question format. AI systems often treat a question H2 as a prompt and cite the answer beneath it."

**line ~931 recommendation**
- Before: "Rewrite H2 headings as questions your audience asks. For example, instead of \"Domain Authority Metrics\" use \"How does domain authority affect AI citations?\". 78.4% of ChatGPT-cited pages use question-based H2 headings."
- After: "Rewrite H2 headings as questions your audience asks. For example, instead of \"Domain Authority Metrics\" use \"How does domain authority affect AI citations?\". A study of 3M ChatGPT responses found 78.4% of question-related citations came from headings (Kevin Indig / Growth Memo)."

### Marketing pages (default gettext domain)

**`home_live.html.heex` (line ~118)**
- Before: "ChatGPT, Perplexity, and Google AI Overviews rely on structured data. We validate JSON-LD with Schema.org vocabulary across 17 high-value types and check entity linking."
- After: "Structured data makes your entities and content unambiguously machine-readable for agents and search indexes. We validate JSON-LD with Schema.org vocabulary across 17 high-value types and check entity linking."

**`about_live.html.heex` (line ~329)**
- Before: "AI-powered search engines like ChatGPT, Perplexity, and Google AI Overviews rely on structured data to understand your content. JSON-LD with Schema.org vocabulary tells AI exactly what your page represents: product, article, organization, or service. We validate 17 high-value schema types and check for proper entity linking."
- After: "Structured data makes your content unambiguously machine-readable. JSON-LD with Schema.org vocabulary tells agents and search engines exactly what your page represents: product, article, organization, or service. Its benefit for AI search is indirect, via the search indexes that feed products like ChatGPT and Perplexity. We validate 17 high-value schema types and check for proper entity linking."

**`compare_live.html.heex` (line ~229)**
- Before: "ChatGPT, Perplexity, and Google AI Overviews rely on structured data. Compare JSON-LD coverage, Schema.org vocabulary, and entity linking across both sites."
- After: "Structured data makes content machine-readable for agents and search indexes. Compare JSON-LD coverage, Schema.org vocabulary, and entity linking across both sites."

## References to add in-UI

- 2.1 / 2.3 / 2.7 references: add Ahrefs schema study + searchVIU (to source the "indirect/parseability" framing).
- semantics question-heading references: add Kevin Indig / Growth Memo study (canonical URL pinned during implementation).

## Mechanics (i18n)

- **Checker strings** (`structured_data_checker.ex`, `discovery_checker.ex`, `semantics_checker.ex`) live in the **scanner** Gettext domain but are plain string literals translated at render time by `ScanTranslations` via `Gettext.dgettext`. `mix gettext.extract` does NOT pick them up. `priv/gettext/scanner.pot`, `en/.../scanner.po`, and `nl/.../scanner.po` are maintained by hand with custom `#: scanner checkpoint <field> (<id>)` reference comments. Each changed string requires: edit source -> replace old msgid with new msgid + new NL msgstr in `nl/scanner.po` -> mirror msgid in `scanner.pot` and `en/scanner.po` (empty msgstr, falls back to msgid).
- DB note: scored checkpoint text is stored in English at scan time, so already-completed scans keep old text; only new scans get the new copy. Old NL msgids can be left in place harmlessly or removed.
- **Marketing pages** use `gettext()` macros in the **default** domain: edit heex -> `mix gettext.extract && mix gettext.merge priv/gettext` (Docker) -> translate the new `nl/default.po` entries.

## Out of scope (separate pass)

NL blog posts (`blog_posts/nl/how_chatgpt_chooses...`, `how_claude_selects...`, `how_google_ai_overviews...`, `seo_vs_aeo...`) repeat 8x / 3,2x / 78,4% as headline facts. They need a reconciliation pass so they do not contradict the corrected engine copy (and the planned Ahrefs post). Tracked separately.

## Scoring / weights

No change. The Category 2 (structured_data, 20%) checks themselves are sound for agent parseability and rich results. The weight is defensible under the reframed positioning; changing it would retroactively reshuffle every score and ranking, so it is left as a separate product decision.
