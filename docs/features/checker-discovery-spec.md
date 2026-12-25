# Discovery Checker Specification

> **Historical note:** This document describes the superseded Elixir discovery checker. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Categorie 1: AI Content Discovery (30%). Checkt of AI systemen de content kunnen vinden, crawlen en begrijpen.

## Module

```
lib/isagentready/scanning/checkers/discovery_checker.ex
```

## Overzicht

14 checkpoints, 180 punten maximaal (inclusief conditional agent content contracts, soft-404 hygiene 1.13 en de emerging DNS-AID bonus 1.14; zie [scanner-specification.md](scanner-specification.md) voor 1.13 en 1.14). Deze categorie test de fundamentele signalen die AI crawlers vertellen welke content bestaat, wat is toegestaan, en hoe het efficiënt geconsumeerd kan worden.

The current scoring contract assigns checkpoint 1.4 (`llms.txt`) to the emerging
component with a maximum of 15 points. It is bonus evidence and does not change
the headline score, grade, rankings, or monitoring thresholds. Keep the scoring
role in [scanner-specification.md](scanner-specification.md) and
[scoring-spec.md](scoring-spec.md) authoritative when these implementation notes
change.

## Methodology 2026-09-02 normative discovery rules

The following rules replace older illustrative pseudocode in this document for
checkpoints 1.1, 1.2, 1.6, 1.9, and 1.10.

- **1.1 robots.txt validity and availability:** HTTP 200 passes only for a
  response whose parsed media type is exactly `text/plain`, with at least one
  parseable RFC 9309 user-agent group and a valid product token. A product token
  contains only ASCII letters, `_`, or `-`, or is exactly `*`; slash-version
  forms are invalid records and do not interrupt the surrounding valid group.
  HTML never passes. HTTP 4xx means unavailable and produces `skip` with a zero
  maximum because crawling is allowed. HTTP 5xx and transport failures remain
  explicitly uncertain and produce partial evidence instead of a definitive
  failure. Duplicate and consecutive groups for the same user agent are merged.
- **1.2 effective AI crawler access:** the checker evaluates effective access,
  not the presence of an `Allow` line. Missing robots.txt on HTTP 4xx and rules
  that implicitly allow access pass. `Disallow: /` fails when it is the effective
  longest match. Targeted restrictions are partial. A specific user-agent group
  takes precedence over wildcard, repeated groups combine, and an equal-length
  `Allow` wins over `Disallow`. Matching supports `*`, a terminal `$`, normalized
  percent-encoded and UTF-8 octets, and reserved-character distinctions. Crawl
  targets use the encoded path plus query. A trailing `*` on an unanchored
  prefix and a terminal `*$` both describe that same prefix match set, while a
  true exact anchor such as `/private$` remains distinct. Crawl access is not
  described as training consent.
- **1.6 editorial freshness:** this checkpoint applies only to Article,
  NewsArticle, BlogPosting, `og:type=article`, or a clear `<article>` surface.
  Dates are parsed rather than detected by key presence. A valid modification
  date passes, and a valid publication date without a valid modification date is
  partial. Invalid or absent dates fail only on an applicable editorial page.
  A `time` element counts only with explicit publication semantics such as
  `itemprop="datePublished"`. Other pages skip with a zero maximum. This
  checkpoint is bonus evidence.
- **1.9 verified API Link discovery:** this checkpoint applies only with positive
  API surface evidence from a checker that ran earlier. It returns before Link
  parsing or target fetches on an ordinary website and never emits API surface
  evidence itself. Only `api-catalog`, `service-desc`, and `service-doc` count.
  OpenAPI JSON or YAML must parse into a usable description, catalogs must have a
  concrete RFC 9264 and RFC 9727 linkset shape, and service documentation must be
  authentic and recognizably about an API. `related`, `describedby`, and
  `sitemap` are incidental. Multiple Link fields, quoted commas and escapes,
  link values, and relation tokens remain supported. This checkpoint is bonus
  evidence.
- **1.10 Content-Usage:** the current AIPREF work-in-progress syntax is accepted
  from an RFC 9651 response-header dictionary or a matching robots.txt directive.
  Core labels are exactly `train-ai` and `search`; values are the case-sensitive
  tokens `y` and `n`. A robots directive can be scoped by user-agent group and by
  an optional path that begins with `/`; the RFC 9309 matcher selects the longest
  matching encoded path-plus-query target. Robots preferences count only when the
  selected user agent may crawl that same target. Record labels are
  case-insensitive and accept the specified whitespace around the colon. The RFC
  9651 parser fully consumes every member, inner-list item, and parameter,
  including numeric bounds, byte-sequence base64, and display-string UTF-8.
  It accepts optional SP after a parameter semicolon, requires lowercase hex in
  display-string percent escapes, trims only leading SP before the dictionary,
  and retains OWS around commas and after the final member.
  Valid parameters and extension members are ignored after parsing, unknown core
  values are ignored, and the last duplicate member wins. An invalid dictionary
  is unknown and never passes. Legacy
  `Content-Signal` earns partial credit only, while valid current syntax takes
  precedence. Preferences are metadata, not access control.

Primary standards references are RFC 9309 and RFC 9651. The 1.10 rule
follows the AIPREF working-group drafts of 2026-08-25. The vocabulary drafts
since -08 (2026-09-14) have a third label, `ai-use`. The scanner does not read it yet,
so a header with only `ai-use` is not understood:

- <https://www.rfc-editor.org/rfc/rfc9309>
- <https://ietf-wg-aipref.github.io/drafts/draft-ietf-aipref-attach.html>
- <https://ietf-wg-aipref.github.io/drafts/draft-ietf-aipref-vocab.html>
- <https://www.rfc-editor.org/rfc/rfc9651>

De runtime-integriteitslaag blijft read-only, same-origin, credential-free, byte-bounded en
time-bounded. Voor iedere scan wordt een willekeurig same-origin ontbrekend pad opgehaald. Alleen
een echte 404 of 410 na redirects bevestigt dat HTML-resultaten geen generieke soft-404 zijn. De
sitemapparser valideert `lastmod` en controleert een begrensde sample van same-origin `loc` URLs.
De llms.txt-parser controleert eveneens alleen een begrensde sample van gedeclareerde same-origin
Markdownlinks. Cross-origin, private, loopback en link-local doelen worden niet gevolgd.

> **Beslissingen:** Floki verwerkt HTML metadata. Een begrensde gedeelde RFC 9309
> parser en octetmatcher verwerkt robotsgroepen, crawlregels en Content-Usage
> padselectie. Zie [design-decisions.md](design-decisions.md).

## Behaviour

```elixir
defmodule Isagentready.Scanning.Checkers.DiscoveryChecker do
  @behaviour Isagentready.Scanning.Checkers.Checker

  @impl true
  def check(%{url: url, page: page, resources: resources}) do
    checkpoints = [
      check_robots_txt(resources),
      check_ai_crawler_directives(resources),
      check_sitemap(resources),
      check_llms_txt(resources),
      check_meta_robots(page),
    ]

    %{
      category: :discovery,
      score: Enum.sum(Enum.map(checkpoints, & &1.score)),
      max_score: Enum.sum(Enum.map(checkpoints, & &1.max_score)),
      checkpoints: checkpoints
    }
  end
end
```

## Benodigde Data

| Data | Bron | Pad |
|------|------|-----|
| robots.txt | `resources["/robots.txt"]` | HTTP GET |
| XML Sitemap | `resources["/sitemap.xml"]`, `resources["/sitemap_index.xml"]` | HTTP GET |
| llms.txt | `resources["/llms.txt"]`, `resources["/llms-full.txt"]` | HTTP GET |
| HTML pagina | `page.body` | Reeds gefetcht |
| Response headers | `page.headers` | Reeds gefetcht |

---

## Checkpoint 1.1: robots.txt aanwezig (15 punten)

### Logica

```elixir
defp check_robots_txt(resources) do
  case resources["/robots.txt"] do
    {:ok, %{status: 200, headers: headers, body: body}} ->
      content_type = Map.get(headers, "content-type", "")
      is_text = String.contains?(content_type, "text/plain")
      is_valid = not is_html_error_page?(body) and String.length(body) > 0

      cond do
        is_text and is_valid ->
          %{id: "1.1", name: "robots.txt aanwezig", status: :pass, score: 15, max_score: 15,
            details: "robots.txt gevonden met valide syntax.",
            recommendation: nil}

        not is_text ->
          %{id: "1.1", name: "robots.txt aanwezig", status: :fail, score: 0, max_score: 15,
            details: "robots.txt retourneert Content-Type '#{content_type}' in plaats van text/plain. Mogelijk een HTML error page.",
            recommendation: "Zorg dat /robots.txt een text/plain bestand retourneert met valide robots.txt syntax."}

        true ->
          %{id: "1.1", name: "robots.txt aanwezig", status: :fail, score: 0, max_score: 15,
            details: "robots.txt lijkt een HTML error page te zijn in plaats van een geldig robots.txt bestand.",
            recommendation: "Maak een geldig robots.txt bestand aan in de root van je website."}
      end

    {:ok, %{status: status}} ->
      %{id: "1.1", name: "robots.txt aanwezig", status: :fail, score: 0, max_score: 15,
        details: "robots.txt retourneert HTTP #{status}.",
        recommendation: "Maak een robots.txt bestand aan. Zie https://developers.google.com/search/docs/crawling-indexing/robots/create-robots-txt"}

    {:error, _} ->
      %{id: "1.1", name: "robots.txt aanwezig", status: :fail, score: 0, max_score: 15,
        details: "robots.txt kon niet worden opgehaald.",
        recommendation: "Maak een robots.txt bestand aan in de root van je website."}
  end
end
```

### HTML Error Page Detectie

```elixir
defp is_html_error_page?(body) do
  downcased = String.downcase(body)
  String.contains?(downcased, "<!doctype") or
  String.contains?(downcased, "<html") or
  String.contains?(downcased, "<head")
end
```

---

## Checkpoint 1.2: AI Crawler Directives (20 punten)

### Bekende AI User-Agents

```elixir
@ai_user_agents [
  "GPTBot",
  "Google-Extended",
  "ChatGPT-User",
  "ClaudeBot",
  "Amazonbot",
  "Claude-User",
  "Bytespider",
  "CCBot",
  "PerplexityBot",
  "Applebot-Extended",
  "meta-externalagent",
  "Claude-SearchBot",
  "OAI-SearchBot"
]
```

### Logica

```elixir
defp check_ai_crawler_directives(resources) do
  case resources["/robots.txt"] do
    {:ok, %{status: 200, body: body}} when body != "" ->
      rules = parse_robots_txt(body)
      ai_rules = extract_ai_rules(rules)

      cond do
        # Minstens 1 AI agent expliciet Allow
        has_explicit_allows?(ai_rules) ->
          allowed = Enum.filter(ai_rules, fn {_agent, status} -> status == :allow end) |> Enum.map(&elem(&1, 0))
          %{id: "1.2", name: "AI crawler directives", status: :pass, score: 20, max_score: 20,
            details: "AI crawlers expliciet toegestaan: #{Enum.join(allowed, ", ")}.",
            recommendation: nil}

        # Alle AI agents expliciet Disallow
        all_disallowed?(ai_rules) ->
          blocked = Enum.map(ai_rules, &elem(&1, 0))
          %{id: "1.2", name: "AI crawler directives", status: :fail, score: 0, max_score: 20,
            details: "Alle bekende AI crawlers zijn geblokkeerd: #{Enum.join(blocked, ", ")}.",
            recommendation: "Overweeg om AI crawlers toe te staan als je wilt dat AI systemen je content kunnen indexeren. Voeg specifieke Allow regels toe voor gewenste AI agents."}

        # Geen expliciete AI regels (default: impliciet allowed via *)
        no_ai_specific_rules?(ai_rules) ->
          wildcard = get_wildcard_rule(rules)
          case wildcard do
            :allow ->
              %{id: "1.2", name: "AI crawler directives", status: :partial, score: 12, max_score: 20,
                details: "Geen AI-specifieke regels gevonden. Wildcard (*) staat crawling toe - AI crawlers zijn impliciet toegestaan.",
                recommendation: "Voeg expliciete regels toe voor AI crawlers. Voorbeeld:\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /"}

            :disallow ->
              %{id: "1.2", name: "AI crawler directives", status: :fail, score: 0, max_score: 20,
                details: "Wildcard (*) blokkeert alle crawlers, inclusief AI agents.",
                recommendation: "Als je AI crawlers wilt toestaan, voeg specifieke Allow regels toe boven de wildcard Disallow."}
          end

        # Mix van allow en disallow
        true ->
          {allowed, blocked} = Enum.split_with(ai_rules, fn {_agent, status} -> status == :allow end)
          score = round(length(allowed) / length(@ai_user_agents) * 20)
          %{id: "1.2", name: "AI crawler directives", status: :partial, score: score, max_score: 20,
            details: "#{length(allowed)} AI crawlers toegestaan, #{length(blocked)} geblokkeerd.",
            recommendation: "Overweeg om meer AI crawlers toe te staan voor bredere zichtbaarheid."}
      end

    _ ->
      # Geen robots.txt = alles impliciet allowed
      %{id: "1.2", name: "AI crawler directives", status: :partial, score: 12, max_score: 20,
        details: "Geen robots.txt gevonden. Alle crawlers (inclusief AI) zijn impliciet toegestaan.",
        recommendation: "Maak een robots.txt aan met expliciete AI crawler regels."}
  end
end
```

### robots.txt Parser

```elixir
defp parse_robots_txt(body) do
  body
  |> String.split("\n")
  |> Enum.map(&String.trim/1)
  |> Enum.reject(fn line -> line == "" or String.starts_with?(line, "#") end)
  |> parse_rules([])
end

# Retourneert: [%{user_agent: "GPTBot", rules: [{:allow, "/"}, {:disallow, "/private"}]}]
defp parse_rules([], acc), do: Enum.reverse(acc)
defp parse_rules([line | rest], acc) do
  cond do
    String.starts_with?(String.downcase(line), "user-agent:") ->
      agent = line |> String.split(":", parts: 2) |> List.last() |> String.trim()
      parse_rules(rest, [%{user_agent: agent, rules: []} | acc])

    String.starts_with?(String.downcase(line), "allow:") and acc != [] ->
      path = line |> String.split(":", parts: 2) |> List.last() |> String.trim()
      [current | rest_acc] = acc
      updated = %{current | rules: current.rules ++ [{:allow, path}]}
      parse_rules(rest, [updated | rest_acc])

    String.starts_with?(String.downcase(line), "disallow:") and acc != [] ->
      path = line |> String.split(":", parts: 2) |> List.last() |> String.trim()
      [current | rest_acc] = acc
      updated = %{current | rules: current.rules ++ [{:disallow, path}]}
      parse_rules(rest, [updated | rest_acc])

    true ->
      parse_rules(rest, acc)
  end
end
```

---

## Checkpoint 1.3: XML Sitemap (15 punten)

### Logica

```elixir
defp check_sitemap(resources) do
  # 1. Check robots.txt voor Sitemap: directive
  sitemap_from_robots = extract_sitemap_urls(resources["/robots.txt"])

  # 2. Check standaard locaties
  sitemap_paths = ["/sitemap.xml", "/sitemap_index.xml"]
  direct_sitemaps = Enum.filter(sitemap_paths, fn path ->
    case resources[path] do
      {:ok, %{status: 200, body: body}} -> is_valid_sitemap_xml?(body)
      _ -> false
    end
  end)

  cond do
    # Sitemap gevonden en valide XML
    length(sitemap_from_robots) > 0 or length(direct_sitemaps) > 0 ->
      found_via = cond do
        length(sitemap_from_robots) > 0 and length(direct_sitemaps) > 0 -> "robots.txt Sitemap directive en directe URL"
        length(sitemap_from_robots) > 0 -> "robots.txt Sitemap directive"
        true -> Enum.join(direct_sitemaps, ", ")
      end
      %{id: "1.3", name: "XML Sitemap", status: :pass, score: 15, max_score: 15,
        details: "Sitemap gevonden via #{found_via}.",
        recommendation: nil}

    true ->
      %{id: "1.3", name: "XML Sitemap", status: :fail, score: 0, max_score: 15,
        details: "Geen valide XML sitemap gevonden.",
        recommendation: "Maak een XML sitemap aan en verwijs ernaar in robots.txt:\nSitemap: https://example.com/sitemap.xml"}
  end
end

defp is_valid_sitemap_xml?(body) do
  # SweetXml parse attempt - valid XML with urlset or sitemapindex root
  try do
    import SweetXml
    doc = SweetXml.parse(body)
    # Check root element is urlset or sitemapindex
    root_name = xpath(doc, ~x"name(/*)"s)
    root_name in ["urlset", "sitemapindex"]
  rescue
    _ -> false
  end
end

defp extract_sitemap_urls(robots_result) do
  case robots_result do
    {:ok, %{status: 200, body: body}} ->
      body
      |> String.split("\n")
      |> Enum.filter(fn line -> String.starts_with?(String.downcase(String.trim(line)), "sitemap:") end)
      |> Enum.map(fn line -> line |> String.split(":", parts: 2) |> List.last() |> String.trim() end)
    _ -> []
  end
end
```

---

## Checkpoint 1.4: llms.txt (15 punten)

### Marktcontext (feb 2026)

llms.txt is voorgesteld door Jeremy Howard (september 2024) als een markdown bestand op `/llms.txt` dat LLM-vriendelijke content biedt. Huidige marktpositie:

| Metriek | Waarde | Bron |
|---------|--------|------|
| Adoptie onder 300k domeinen | ~10% | SE Ranking (2026) |
| BuiltWith tracking | ~844.000 sites | BuiltWith (okt 2025) |
| Top 1.000 websites globaal | 0 | llms-txt.io (jul 2025) |
| LLM providers die het officieel gebruiken | 0 | SE Ranking, Google (John Mueller) |

**Adoptie is geconcentreerd in developer tools en technische documentatie** - Anthropic, Cloudflare, Vercel, Astro, Cursor, Stripe. De brede markt heeft het nog niet geadopteerd.

**Effectiviteit:** SE Ranking's analyse (300k domeinen, XGBoost modelling) vond geen correlatie tussen llms.txt aanwezigheid en AI-citaties. 8 van 9 sites zagen geen meetbare verandering na implementatie. Google's John Mueller vergeleek het met de gedepreceerde keywords meta tag.

**Waarom we het toch checken:** llms.txt is laagdrempelig (makkelijk te implementeren), signaleert bewustzijn van AI-readiness, en past in de "agent-ready web" visie van IsAgentReady. Mocht het alsnog standaard worden, dan zijn early adopters voorbereid. De 15 punten wegen de lage adoptie af tegen het signaalwaarde - zie [design-decisions.md](design-decisions.md#llmstxt-scoring) voor de volledige rationale.

### Logica

```elixir
defp check_llms_txt(resources) do
  llms_txt = resources["/llms.txt"]
  llms_full = resources["/llms-full.txt"]

  has_llms_txt = match?({:ok, %{status: 200}}, llms_txt)
  has_llms_full = match?({:ok, %{status: 200}}, llms_full)

  cond do
    has_llms_txt ->
      {:ok, %{body: body, headers: headers}} = llms_txt
      content_type = Map.get(headers, "content-type", "")
      valid_ct = String.contains?(content_type, "text/plain") or String.contains?(content_type, "text/markdown")
      starts_with_heading = body |> String.trim_leading() |> String.starts_with?("#")
      has_url = String.contains?(body, "https://") or String.contains?(body, "http://")

      cond do
        (valid_ct or true) and starts_with_heading and has_url ->
          bonus = if has_llms_full, do: " + llms-full.txt companion gevonden.", else: ""
          %{id: "1.4", name: "llms.txt", status: :pass, score: 15, max_score: 15,
            details: "llms.txt gevonden met heading en URL.#{bonus}",
            recommendation: nil}

        true ->
          issues = []
          issues = if not starts_with_heading, do: issues ++ ["begint niet met # heading"], else: issues
          issues = if not has_url, do: issues ++ ["bevat geen URL"], else: issues
          %{id: "1.4", name: "llms.txt", status: :partial, score: 8, max_score: 15,
            details: "llms.txt gevonden maar #{Enum.join(issues, " en ")}.",
            recommendation: "Verbeter llms.txt: begin met een # heading en voeg minstens een URL toe. Zie https://llmstxt.org/ voor het format."}
      end

    true ->
      %{id: "1.4", name: "llms.txt", status: :fail, score: 0, max_score: 15,
        details: "Geen llms.txt gevonden.",
        recommendation: "Maak een /llms.txt aan die je website beschrijft voor LLMs. Format:\n# Website Naam\n> Korte beschrijving\n\n## Secties\n- [Pagina](https://example.com/pagina): beschrijving\n\nZie https://llmstxt.org/"}
  end
end
```

---

## Checkpoint 1.5: Meta Robots / X-Robots-Tag (15 punten)

### Logica

```elixir
@restrictive_directives ~w(noindex nofollow nosnippet noai noimageai)

defp check_meta_robots(page) do
  meta_robots = extract_meta_robots(page.body)
  x_robots = Map.get(page.headers, "x-robots-tag", "")

  all_directives = parse_directives(meta_robots) ++ parse_directives(x_robots)
  restrictive = Enum.filter(all_directives, fn d -> d in @restrictive_directives end) |> Enum.uniq()

  cond do
    "noindex" in restrictive ->
      %{id: "1.5", name: "Meta robots / X-Robots-Tag", status: :fail, score: 0, max_score: 15,
        details: "noindex directive gevonden - pagina wordt niet geïndexeerd door AI systemen.",
        recommendation: "Verwijder de noindex directive als je wilt dat AI systemen je content kunnen vinden."}

    length(restrictive) > 0 ->
      score = max(0, 15 - length(restrictive) * 5)
      %{id: "1.5", name: "Meta robots / X-Robots-Tag", status: :partial, score: score, max_score: 15,
        details: "Restrictieve directives gevonden: #{Enum.join(restrictive, ", ")}.",
        recommendation: "Overweeg of #{Enum.join(restrictive, ", ")} wenselijk is voor AI agent toegang."}

    true ->
      %{id: "1.5", name: "Meta robots / X-Robots-Tag", status: :pass, score: 15, max_score: 15,
        details: "Geen restrictieve robots directives gevonden.",
        recommendation: nil}
  end
end

defp extract_meta_robots(html) do
  {:ok, doc} = Floki.parse_document(html)

  doc
  |> Floki.find("meta[name='robots']")
  |> Floki.attribute("content")
  |> List.first("")
end

defp parse_directives(value) do
  value
  |> String.downcase()
  |> String.split([",", " "], trim: true)
  |> Enum.map(&String.trim/1)
end
```

---

## Puntenverdeling Overzicht

| ID | Checkpoint | Max | Type |
|----|-----------|-----|------|
| 1.1 | robots.txt aanwezig | 15 | Binair (aanwezig + valide) |
| 1.2 | AI crawler directives | 15 | Gradueel (per agent) |
| 1.3 | XML Sitemap | 15 | Binair (gevonden + valide XML) |
| 1.4 | llms.txt | 15 | Binair + validatie |
| 1.5 | Meta robots / X-Robots-Tag | 15 | Gradueel (aftrek per restrictie) |
| 1.8 | HTTP bot accessibility | 15 | Binair (HTTP status) |
| **Totaal** | | **90** | |

## Test Strategie

```elixir
# test/isagentready/scanning/checkers/discovery_checker_test.exs
describe "check_robots_txt" do
  test "pass: valid robots.txt with text/plain content type"
  test "fail: robots.txt returns HTML error page"
  test "fail: robots.txt returns 404"
  test "fail: robots.txt returns wrong content type"
end

describe "check_ai_crawler_directives" do
  test "pass: explicit Allow for GPTBot and ClaudeBot"
  test "partial: no AI-specific rules, wildcard allows"
  test "fail: all AI crawlers explicitly disallowed"
  test "partial: mix of allowed and blocked AI crawlers"
  test "partial: no robots.txt (implicit allow)"
end

describe "check_sitemap" do
  test "pass: sitemap found via robots.txt directive"
  test "pass: sitemap found at /sitemap.xml"
  test "pass: sitemap index found"
  test "fail: no sitemap found anywhere"
end

describe "check_llms_txt" do
  test "pass: valid llms.txt with heading and URL"
  test "partial: llms.txt without heading"
  test "fail: no llms.txt"
  test "pass with bonus: llms-full.txt also present"
end

describe "check_meta_robots" do
  test "pass: no restrictive directives"
  test "fail: noindex present"
  test "partial: noai present"
  test "handles X-Robots-Tag header"
end

```

_Laatste update: 2026-09-02_
