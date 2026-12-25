# Semantics Checker Specification

> **Historical note:** This document describes the superseded Elixir semantics checker. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Categorie 3: Content & Semantics (20%). Checkt de semantische signalen in de opgehaalde HTML. Algemene browseragents kunnen de DOM, accessibility tree en screenshots combineren. De accessibility-checks zijn vooral relevant voor compatibele en snapshot-afhankelijke browseragents.

## Module

```
lib/isagentready/scanning/checkers/semantics_checker.ex
```

## Overzicht

14 checkpoints. Parset HTML voor semantic structuur, heading hierarchy, ARIA landmarks, SSR detectie, form labels, autocomplete, keyboard navigability, document title, button names, aria-hidden misuse en dynamic widget state. Retired 3.8 en Retired 3.16 blijven alleen historisch leesbaar.

> **Beslissing:** Gebruik Floki voor alle HTML/DOM parsing. Geen regex voor HTML tag extractie. Zie [design-decisions.md](design-decisions.md).

## Benodigde Data

| Data | Bron |
|------|------|
| HTML pagina | `page.body`: reeds gefetcht |

Geen extra HTTP requests nodig.

---

## Checkpoint 3.1: Server-side Rendered Content (20 punten)

Detecteert of de pagina betekenisvolle content bevat in de raw HTML response, of dat JavaScript nodig is om content te renderen.

### Logica

```elixir
defp check_ssr(page) do
  body = page.body
  {:ok, doc} = Floki.parse_document(body)
  visible_text = extract_visible_text(body)
  text_length = String.length(visible_text)

  has_noscript = Floki.find(doc, "noscript") |> length() > 0
  is_spa_shell = is_spa_shell?(body)

  cond do
    text_length >= 200 and not is_spa_shell ->
      %{id: "3.1", name: "Server-side rendered content", status: :pass, score: 20, max_score: 20,
        details: "#{text_length} characters zichtbare tekst in raw HTML. Content is server-side gerenderd.",
        recommendation: nil}

    text_length >= 50 and text_length < 200 ->
      %{id: "3.1", name: "Server-side rendered content", status: :partial, score: 10, max_score: 20,
        details: "Beperkte content in raw HTML (#{text_length} chars). Mogelijk wordt content client-side gerenderd.",
        recommendation: "Zorg voor server-side rendering (SSR) zodat fetch-only crawlers en non-rendered retrieval je content in de initial HTML kunnen lezen. Gebruik Next.js SSR/SSG, Nuxt, Phoenix LiveView, of vergelijkbare frameworks."}

    is_spa_shell ->
      noscript_note = if has_noscript, do: " <noscript> fallback aanwezig.", else: ""
      score = if has_noscript, do: 5, else: 0
      %{id: "3.1", name: "Server-side rendered content", status: :fail, score: score, max_score: 20,
        details: "SPA shell gedetecteerd: body bevat voornamelijk JavaScript bundles.#{noscript_note}",
        recommendation: "Implementeer SSR voor je SPA zodat fetch-only crawlers en non-rendered retrieval betekenisvolle initial HTML ontvangen. Render-capable browseragents kunnen client-side JavaScript wel verwerken. Overweeg:\n- Next.js met SSR/SSG\n- Nuxt met SSR\n- Angular Universal\n- React Server Components"}

    true ->
      %{id: "3.1", name: "Server-side rendered content", status: :fail, score: 0, max_score: 20,
        details: "Minimale content in raw HTML (#{text_length} chars).",
        recommendation: "Zorg dat je server meaningful HTML retourneert, niet alleen een lege shell die door JavaScript gevuld wordt."}
  end
end

defp extract_visible_text(html) do
  {:ok, doc} = Floki.parse_document(html)

  doc
  |> Floki.filter_out("script")
  |> Floki.filter_out("style")
  |> Floki.text(sep: " ")
  |> String.replace(~r/\s+/, " ")
  |> String.trim()
end

defp is_spa_shell?(html) do
  {:ok, doc} = Floki.parse_document(html)

  body = Floki.find(doc, "body")
  visible = body |> Floki.filter_out("script") |> Floki.filter_out("style") |> Floki.text(sep: " ") |> String.trim()
  script_count = body |> Floki.find("script") |> length()
  has_root_div = Floki.find(body, "div#root, div#app, div#__next, div#__nuxt") |> length() > 0

  String.length(visible) < 100 and (script_count >= 3 or has_root_div)
end
```

---

## Checkpoint 3.2: Heading Hierarchy (20 punten)

### Logica

```elixir
defp check_heading_hierarchy(html) do
  headings = extract_headings(html)

  h1_count = Enum.count(headings, fn {level, _text} -> level == 1 end)
  has_meaningful_text = Enum.all?(headings, fn {_level, text} -> String.length(String.trim(text)) > 0 end)
  skips_levels = has_level_skips?(headings)

  issues = []
  issues = if h1_count == 0, do: issues ++ ["geen <h1> gevonden"], else: issues
  issues = if h1_count > 1, do: issues ++ ["#{h1_count} <h1> tags (verwacht: 1)"], else: issues
  issues = if skips_levels, do: issues ++ ["heading levels worden overgeslagen"], else: issues
  issues = if not has_meaningful_text, do: issues ++ ["lege headings gevonden"], else: issues

  score = 20
  score = score - (if h1_count != 1, do: 8, else: 0)
  score = score - (if skips_levels, do: 6, else: 0)
  score = score - (if not has_meaningful_text, do: 6, else: 0)
  score = max(0, score)

  cond do
    length(issues) == 0 ->
      %{id: "3.2", name: "Heading hierarchy", status: :pass, score: 20, max_score: 20,
        details: "Correcte heading hierarchy: 1x <h1>, geen overgeslagen levels, #{length(headings)} headings totaal.",
        recommendation: nil}

    score > 0 ->
      %{id: "3.2", name: "Heading hierarchy", status: :partial, score: score, max_score: 20,
        details: "Heading issues: #{Enum.join(issues, ", ")}.",
        recommendation: "Fix de heading hierarchy:\n- Gebruik precies één <h1> per pagina\n- Sla geen heading levels over (h1 → h2 → h3, niet h1 → h3)\n- Zorg dat alle headings betekenisvolle tekst bevatten"}

    true ->
      %{id: "3.2", name: "Heading hierarchy", status: :fail, score: 0, max_score: 20,
        details: "Ernstige heading problemen: #{Enum.join(issues, ", ")}.",
        recommendation: "Herstructureer je headings: gebruik één betekenisvolle h1 en sla geen headingniveaus over."}
  end
end

defp extract_headings(html) do
  {:ok, doc} = Floki.parse_document(html)

  for level <- 1..6,
      node <- Floki.find(doc, "h#{level}") do
    {level, Floki.text(node) |> String.trim()}
  end
  |> Enum.sort_by(fn {_, _} -> nil end)  # Preserve document order via Floki
end

defp has_level_skips?(headings) do
  levels = Enum.map(headings, fn {level, _} -> level end)

  levels
  |> Enum.zip(Enum.drop(levels, 1))
  |> Enum.any?(fn {current, next} -> next > current + 1 end)
end
```

---

## Checkpoint 3.3: Semantic HTML Elementen (20 punten)

### Logica

```elixir
@semantic_elements ~w(header nav main article footer)
# section telt ook als alternatief voor article

defp check_semantic_html(html) do
  {:ok, doc} = Floki.parse_document(html)

  found = Enum.filter(@semantic_elements, fn element ->
    Floki.find(doc, element) |> length() > 0
  end)

  # section als fallback voor article
  found = if "article" not in found and Floki.find(doc, "section") |> length() > 0 do
    found ++ ["section"]
  else
    found
  end

  found = Enum.uniq(found)
  count = min(length(found), 5)
  score = count * 4  # 4 punten per element, max 20

  cond do
    count >= 4 ->
      %{id: "3.3", name: "Semantic HTML elementen", status: :pass, score: score, max_score: 20,
        details: "#{count} semantic elementen gevonden: #{Enum.join(found, ", ")}.",
        recommendation: nil}

    count >= 2 ->
      missing = @semantic_elements -- found
      %{id: "3.3", name: "Semantic HTML elementen", status: :partial, score: score, max_score: 20,
        details: "#{count} semantic elementen gevonden: #{Enum.join(found, ", ")}. Ontbreekt: #{Enum.join(missing, ", ")}.",
        recommendation: "Voeg ontbrekende semantic elementen toe: #{Enum.join(missing, ", ")}. Deze helpen AI agents de pagina-structuur te begrijpen."}

    true ->
      %{id: "3.3", name: "Semantic HTML elementen", status: :fail, score: score, max_score: 20,
        details: "Slechts #{count} semantic element(en) gevonden.",
        recommendation: "Gebruik semantic HTML: <header>, <nav>, <main>, <article>/<section>, <footer>. Vermijd een platte structuur met alleen <div> tags."}
  end
end
```

---

## Checkpoint 3.4: Accessible Landmarks & ARIA (10 punten)

Checkt of de pagina herkenbare landmark regions heeft (via semantic HTML of ARIA roles) en of er additionele ARIA attributen worden gebruikt die echte waarde toevoegen.

**Kernprincipe:** Semantic HTML elementen (`<main>`, `<nav>`, `<header>`, `<footer>`, `<aside>`) bieden **implicit ARIA landmark roles**. De W3C "ARIA in HTML" spec zegt expliciet dat het toevoegen van redundante role attributen (bijv. `role="main"` op `<main>`) **NOT RECOMMENDED** is. Deze check crediteert BEIDE bronnen van landmarks maar beveelt nooit redundante roles aan.

### Implicit landmark mapping

| HTML Element | Implicit ARIA Role | Conditie |
|---|---|---|
| `<main>` | `main` | Altijd |
| `<nav>` | `navigation` | Altijd |
| `<header>` | `banner` | Top-level (niet in article/section) |
| `<footer>` | `contentinfo` | Top-level (niet in article/section) |
| `<aside>` | `complementary` | Altijd |
| `<section>` | `region` | Alleen met accessible name (aria-label) |

### Additionele ARIA attributen (echte waarde)

Attributen die waarde toevoegen BOVENOP semantic HTML:
- `aria-label`: onderscheid meerdere same-type landmarks, labels op interactieve elementen
- `aria-labelledby`: koppel element aan zichtbaar label
- `aria-describedby`: koppel element aan beschrijving/hulptekst
- `aria-live`: dynamische content regio's (chat, notificaties)
- `aria-expanded`: state van toggles/accordions
- `aria-current`: huidige pagina in navigatie
- `aria-hidden`: verberg decoratieve elementen

### Logica

```elixir
@semantic_to_role %{
  "main" => "main",
  "nav" => "navigation",
  "header" => "banner",
  "footer" => "contentinfo",
  "aside" => "complementary"
}
@landmark_roles ~w(main navigation banner contentinfo complementary search region)
@additive_aria_attrs ~w(aria-label aria-labelledby aria-describedby aria-live aria-expanded aria-current aria-hidden)

defp check_aria_landmarks(html) do
  {:ok, doc} = Floki.parse_document(html)

  # Landmarks via semantic HTML (implicit roles)
  semantic_roles = @semantic_to_role
    |> Enum.filter(fn {tag, _} -> Floki.find(doc, tag) |> length() > 0 end)
    |> Enum.map(fn {_, role} -> role end)

  # Landmarks via explicit ARIA role attributes
  explicit_roles = @landmark_roles
    |> Enum.filter(fn role ->
      Floki.find(doc, "[role='#{role}']") |> length() > 0
    end)

  # Deduplicate: count unique landmark types
  landmark_types = Enum.uniq(semantic_roles ++ explicit_roles) |> Enum.sort()
  landmark_count = length(landmark_types)
  semantic_count = length(semantic_roles)

  # Genuinely additive ARIA attributes
  found_attrs = @additive_aria_attrs
    |> Enum.filter(fn attr -> Floki.find(doc, "[#{attr}]") |> length() > 0 end)
  additive_count = length(found_attrs)

  {score, status} = cond do
    landmark_count >= 3 and additive_count >= 1 -> {10, :pass}
    landmark_count >= 3 -> {7, :partial}
    landmark_count >= 1 and additive_count >= 1 -> {5, :partial}
    landmark_count >= 1 or additive_count >= 1 -> {3, :partial}
    true -> {0, :fail}
  end

  # Recommendation nooit redundante roles aanraden
  recommendation = case status do
    :pass -> nil
    :partial when landmark_count >= 3 and semantic_count >= 3 ->
      "Good landmark structure via semantic HTML. Voeg aria-label toe als meerdere landmarks van hetzelfde type bestaan en aria-current='page' op actieve nav links."
    :partial when landmark_count >= 3 ->
      "Landmarks gedefinieerd via ARIA roles. Gebruik liever semantic HTML (<header>, <nav>, <main>, <footer>): W3C preferred."
    :partial ->
      "Gebruik semantic HTML: <header>, <nav>, <main>, <footer>. Deze bieden implicit ARIA landmarks."
    :fail ->
      "Geen landmarks gevonden. Gebruik semantic HTML: <header>, <nav>, <main>, <footer>."
  end

  %{id: "3.4", name: "Accessible landmarks & ARIA", status: status,
    score: score, max_score: 10, details: details, recommendation: recommendation}
end
```

---

## Checkpoint 3.5: Image Alt Text (15 punten)

### Logica

```elixir
defp check_image_alt(html) do
  {:ok, doc} = Floki.parse_document(html)
  images = Floki.find(doc, "img")

  if length(images) == 0 do
    # Geen images = volle punten (geen issue)
    %{id: "3.5", name: "Image alt text", status: :pass, score: 15, max_score: 15,
      details: "Geen <img> tags gevonden: niet van toepassing.",
      recommendation: nil}
  else
    with_alt = Enum.count(images, fn node ->
      # alt="" is acceptabel (decoratief), alt="tekst" is goed, geen alt is slecht
      case Floki.attribute(node, "alt") do
        [_] -> true  # Has alt attribute (even if empty string)
        [] -> false   # No alt attribute at all
      end
    end)

    ratio = with_alt / length(images)
    score = round(ratio * 15)

    cond do
      ratio == 1.0 ->
        %{id: "3.5", name: "Image alt text", status: :pass, score: 15, max_score: 15,
          details: "Alle #{length(images)} images hebben alt attributen.",
          recommendation: nil}

      ratio >= 0.8 ->
        missing = length(images) - with_alt
        %{id: "3.5", name: "Image alt text", status: :partial, score: score, max_score: 15,
          details: "#{with_alt}/#{length(images)} images hebben alt attributen (#{missing} missen).",
          recommendation: "Voeg alt attributen toe aan alle <img> tags. Gebruik alt=\"\" voor decoratieve images, en beschrijvende tekst voor content images."}

      true ->
        missing = length(images) - with_alt
        %{id: "3.5", name: "Image alt text", status: :fail, score: score, max_score: 15,
          details: "#{with_alt}/#{length(images)} images hebben alt attributen (#{missing} missen).",
          recommendation: "#{missing} images missen alt attributen. Dit is slecht voor accessibility en verzwakt het semantische beeld van snapshot-afhankelijke browseragents."}
    end
  end
end
```

---

## Checkpoint 3.6: Language Attribuut (5 punten)

### Logica

```elixir
@valid_lang_pattern ~r/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/

defp check_language(html) do
  {:ok, doc} = Floki.parse_document(html)

  lang = doc
    |> Floki.find("html")
    |> Floki.attribute("lang")
    |> List.first()

  cond do
    is_nil(lang) ->
      %{id: "3.6", name: "Language attribuut", status: :fail, score: 0, max_score: 5,
        details: "Geen lang attribuut op <html> tag.",
        recommendation: "Voeg een lang attribuut toe: <html lang=\"nl\"> of <html lang=\"en\">"}

    Regex.match?(@valid_lang_pattern, lang) ->
      %{id: "3.6", name: "Language attribuut", status: :pass, score: 5, max_score: 5,
        details: "Language attribuut gevonden: #{lang}.",
        recommendation: nil}

    true ->
      %{id: "3.6", name: "Language attribuut", status: :partial, score: 2, max_score: 5,
        details: "Language attribuut '#{lang}' is geen valide BCP 47 code.",
        recommendation: "Gebruik een valide BCP 47 taalcode. Voorbeelden: nl, en, en-US, de-DE."}
  end
end
```

---

## Checkpoint 3.7: Descriptieve Link Teksten (10 punten)

### Logica

```elixir
@generic_link_texts ~w(click here read more learn more here link meer lezen klik hier lees meer)

defp check_link_texts(html) do
  {:ok, doc} = Floki.parse_document(html)

  links = doc
    |> Floki.find("a")
    |> Enum.map(fn node -> Floki.text(node) |> String.trim() |> String.downcase() end)
    |> Enum.reject(& &1 == "")
    |> Enum.take(50)  # Sample max 50 links

  if length(links) == 0 do
    %{id: "3.7", name: "Descriptieve link teksten", status: :pass, score: 10, max_score: 10,
      details: "Geen links gevonden om te evalueren.",
      recommendation: nil}
  else
    generic = Enum.count(links, fn text -> text in @generic_link_texts end)
    descriptive = length(links) - generic
    ratio = descriptive / length(links)
    raw_score = round(ratio * 10)

    status =
      cond do
        generic == 0 -> :pass
        ratio >= 0.8 -> :partial
        true -> :fail
      end

    # Ensure partial status never awards the full score: cap at max_score - 1
    score = if status == :partial, do: min(raw_score, 9), else: raw_score

    cond do
      generic == 0 ->
        %{id: "3.7", name: "Descriptieve link teksten", status: :pass, score: 10, max_score: 10,
          details: "Alle #{length(links)} gesamplde links hebben beschrijvende tekst.",
          recommendation: nil}

      ratio >= 0.8 ->
        %{id: "3.7", name: "Descriptieve link teksten", status: :partial, score: score, max_score: 10,
          details: "#{generic}/#{length(links)} links gebruiken generieke tekst (bijv. 'read more', 'click here').",
          recommendation: "Vervang generieke linkteksten door beschrijvende labels. In plaats van 'Read more' gebruik 'Lees meer over [onderwerp]'."}

      true ->
        %{id: "3.7", name: "Descriptieve link teksten", status: :fail, score: score, max_score: 10,
          details: "#{generic}/#{length(links)} links gebruiken generieke tekst.",
          recommendation: "Te veel generieke linkteksten. AI agents gebruiken linktekst om de bestemming te begrijpen. Maak links beschrijvend."}
    end
  end
end
```

---

## Puntenverdeling Overzicht

| ID | Checkpoint | Max | Type |
|----|-----------|-----|------|
| 3.1 | Server-side rendered content | 20 | Gradueel (text length) |
| 3.2 | Heading hierarchy | 20 | Gradueel (issues) |
| 3.3 | Semantic HTML elementen | 20 | Gradueel (4pt per element) |
| 3.4 | Accessible landmarks & ARIA | 10 | Gradueel (landmarks + additive ARIA) |
| 3.5 | Image alt text | 15 | Gradueel (ratio) |
| 3.6 | Language attribuut | 5 | Binair + validatie |
| 3.7 | Descriptieve link teksten | 10 | Gradueel (ratio) |
| 3.9 | Form label coverage | 10 | Gradueel (ratio) |
| 3.10 | Form field autocomplete | 10 | Gradueel (ratio) |
| 3.11 | Keyboard navigability | 5 | Gradueel (issues) |
| 3.12 | Document title | 10 | Gradueel (quality) |
| 3.13 | Button accessible names | 5 | Gradueel (ratio) |
| 3.14 | aria-hidden misuse | 10 | Gradueel (severity) |
| **Totaal** | | **170** | |

## Test Strategie

```elixir
# test/isagentready/scanning/checkers/semantics_checker_test.exs
describe "check_ssr" do
  test "pass: page with 500+ chars visible text"
  test "partial: page with 100 chars visible text"
  test "fail: SPA shell with root div and script bundles"
  test "fail: SPA with noscript fallback gets partial credit"
end

describe "check_heading_hierarchy" do
  test "pass: single h1, no skipped levels"
  test "partial: multiple h1 tags"
  test "partial: skipped heading levels (h1 -> h3)"
  test "fail: no headings at all"
end

describe "check_semantic_html" do
  test "pass: header, nav, main, article, footer all present"
  test "partial: only header and footer"
  test "fail: only divs, no semantic elements"
  test "section counts as alternative for article"
end

describe "check_aria_landmarks" do
  test "pass: semantic landmarks + additive ARIA"
  test "partial: semantic landmarks only, no ARIA (7pts)"
  test "partial: ARIA roles on divs, no semantic elements (7pts)"
  test "partial: single landmark + ARIA attribute (5pts)"
  test "partial: single landmark only (3pts)"
  test "fail: no landmarks or ARIA"
  test "recognizes all semantic elements as implicit landmarks"
  test "deduplicates semantic and explicit roles"
  test "counts additive ARIA attributes (aria-live, aria-expanded, etc.)"
end

describe "check_image_alt" do
  test "pass: all images have alt"
  test "pass: no images on page"
  test "partial: 80%+ images have alt"
  test "fail: less than 80% have alt"
  test "decorative alt='' is acceptable"
end

describe "check_language" do
  test "pass: valid lang='en'"
  test "pass: valid lang='nl-NL'"
  test "partial: invalid lang value"
  test "fail: no lang attribute"
end

describe "check_link_texts" do
  test "pass: all links descriptive"
  test "partial: some generic links"
  test "fail: majority generic links"
  test "samples max 50 links"
end
```

_Laatste update: 2026-02-26_
