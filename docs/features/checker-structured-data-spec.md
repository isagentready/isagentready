# Structured Data Checker Specification

> **Historical note:** This document describes the superseded Elixir structured data checker. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Categorie 2: Structured Data (20%). Meet machineleesbare context in JSON-LD en gerelateerde auteur- en trustsignalen. Dit is structureel bewijs, geen voorspelling van citaties of agentsucces.

## Module

```
lib/isagentready/scanning/checkers/structured_data_checker.ex
```

## Overzicht

8 actieve checkpoints, 105 ruwe punten voor categorienormalisatie. Dit omvat FAQPage schema, author attribution en trust anchor pages 2.9, dat via de `fetcher:` optie de about-, contact- en privacypagina's ophaalt; zie [scanner-specification.md](scanner-specification.md). De checker parset alle `<script type="application/ld+json">` blokken en valideert JSON-LD structuur, Schema.org types en entity linking. Retired 2.5 blijft alleen als historische documentatie staan.

> **Beslissing:** Gebruik Floki voor HTML parsing (script tags, meta tags extractie). JSON-LD content zelf wordt geparsed via Jason. Zie [design-decisions.md](design-decisions.md).

## Benodigde Data

| Data | Bron |
|------|------|
| HTML pagina | `page.body`: reeds gefetcht |

Geen extra HTTP requests nodig: alles wordt uit de HTML geparsed.

## JSON-LD Extractie (gedeeld)

```elixir
defp extract_json_ld(html) do
  {:ok, doc} = Floki.parse_document(html)

  doc
  |> Floki.find("script[type='application/ld+json']")
  |> Enum.map(fn node ->
    json_content = Floki.text(node)
    case Jason.decode(json_content) do
      {:ok, parsed} -> {:ok, parsed}
      {:error, _} -> {:error, json_content}
    end
  end)
end

defp get_all_types(json_ld_blocks) do
  json_ld_blocks
  |> Enum.filter(fn {status, _} -> status == :ok end)
  |> Enum.flat_map(fn {:ok, block} -> extract_types(block) end)
  |> Enum.uniq()
end

defp extract_types(%{"@type" => type}) when is_binary(type), do: [type]
defp extract_types(%{"@type" => types}) when is_list(types), do: types
defp extract_types(%{"@graph" => graph}) when is_list(graph) do
  Enum.flat_map(graph, &extract_types/1)
end
defp extract_types(_), do: []
```

---

## Checkpoint 2.1: JSON-LD aanwezig (20 punten)

### Logica

```elixir
defp check_json_ld_present(html) do
  blocks = extract_json_ld(html)
  valid_blocks = Enum.filter(blocks, fn
    {:ok, data} -> has_schema_context?(data)
    _ -> false
  end)
  invalid_blocks = Enum.filter(blocks, fn
    {:error, _} -> true
    _ -> false
  end)

  cond do
    length(valid_blocks) > 0 ->
      %{id: "2.1", name: "JSON-LD aanwezig", status: :pass, score: 20, max_score: 20,
        details: "#{length(valid_blocks)} valide JSON-LD block(s) gevonden met Schema.org context.",
        recommendation: nil}

    length(blocks) > 0 and length(invalid_blocks) > 0 ->
      %{id: "2.1", name: "JSON-LD aanwezig", status: :partial, score: 5, max_score: 20,
        details: "JSON-LD script tags gevonden maar #{length(invalid_blocks)} bevat ongeldige JSON.",
        recommendation: "Fix de JSON syntax in je JSON-LD blocks. Gebruik https://validator.schema.org/ om te valideren."}

    length(blocks) > 0 ->
      %{id: "2.1", name: "JSON-LD aanwezig", status: :partial, score: 10, max_score: 20,
        details: "JSON-LD blocks gevonden maar geen Schema.org @context.",
        recommendation: "Voeg '@context': 'https://schema.org' toe aan je JSON-LD blocks."}

    true ->
      %{id: "2.1", name: "JSON-LD aanwezig", status: :fail, score: 0, max_score: 20,
        details: "Geen JSON-LD structured data gevonden.",
        recommendation: "Voeg JSON-LD structured data toe. Minimaal:\n<script type=\"application/ld+json\">\n{\n  \"@context\": \"https://schema.org\",\n  \"@type\": \"WebSite\",\n  \"name\": \"Site Naam\",\n  \"url\": \"https://example.com\"\n}\n</script>"}
  end
end

defp has_schema_context?(%{"@context" => ctx}) do
  ctx_str = if is_binary(ctx), do: ctx, else: inspect(ctx)
  String.contains?(ctx_str, "schema.org")
end
defp has_schema_context?(_), do: false
```

---

## Checkpoint 2.2: Organization / WebSite schema (15 punten)

### Logica

```elixir
@identity_types ["Organization", "WebSite"]
@identity_required ~w(name url)
@identity_bonus ~w(logo sameAs contactPoint description)

defp check_identity_schema(html) do
  blocks = extract_json_ld(html)
  types = get_all_types(blocks)
  identity_entities = find_entities_of_types(blocks, @identity_types)

  cond do
    length(identity_entities) > 0 ->
      entity = List.first(identity_entities)
      has_required = Enum.all?(@identity_required, fn field ->
        not is_nil(Map.get(entity, field)) and Map.get(entity, field) != ""
      end)
      bonus_fields = Enum.filter(@identity_bonus, fn field ->
        not is_nil(Map.get(entity, field)) and Map.get(entity, field) != ""
      end)

      if has_required do
        bonus_note = if length(bonus_fields) > 0, do: " Bonus velden aanwezig: #{Enum.join(bonus_fields, ", ")}.", else: ""
        %{id: "2.2", name: "Organization / WebSite schema", status: :pass, score: 15, max_score: 15,
          details: "#{Map.get(entity, "@type")} schema gevonden met name en url.#{bonus_note}",
          recommendation: nil}
      else
        missing = Enum.reject(@identity_required, fn f -> not is_nil(Map.get(entity, f)) end)
        %{id: "2.2", name: "Organization / WebSite schema", status: :partial, score: 8, max_score: 15,
          details: "#{Map.get(entity, "@type")} schema gevonden maar mist: #{Enum.join(missing, ", ")}.",
          recommendation: "Voeg de ontbrekende velden toe: #{Enum.join(missing, ", ")}."}
      end

    true ->
      %{id: "2.2", name: "Organization / WebSite schema", status: :fail, score: 0, max_score: 15,
        details: "Geen Organization of WebSite schema gevonden.",
        recommendation: "Voeg een Organization of WebSite JSON-LD block toe met minimaal name en url."}
  end
end
```

---

## Checkpoint 2.3: High-value Schema Types (20 punten)

### Logica

De checker bepaalt eerst het paginasurface en beoordeelt daarna alleen de daarvoor relevante
primaire typen. Editorial pagina's gebruiken Article, NewsArticle of BlogPosting, commerce gebruikt
Product, bedrijfs- en servicepagina's gebruiken LocalBusiness of Service. Een gevonden type moet de
vereiste eigenschappen voor dat type bevatten. De score beschrijft uitsluitend structurele dekking
binnen deze methodologie en kent geen empirische citation multiplier toe.

---

## Checkpoint 2.4: Entity Linking (@id) (10 punten)

### Logica

```elixir
defp check_entity_linking(html) do
  blocks = extract_json_ld(html)
  valid = Enum.filter(blocks, fn {s, _} -> s == :ok end) |> Enum.map(fn {:ok, d} -> d end)

  entities_with_id = Enum.flat_map(valid, &find_entities_with_id/1)
  cross_references = find_cross_references(valid)

  cond do
    length(cross_references) > 0 ->
      %{id: "2.4", name: "Entity linking (@id)", status: :pass, score: 10, max_score: 10,
        details: "#{length(entities_with_id)} entities met @id, #{length(cross_references)} cross-references gevonden.",
        recommendation: nil}

    length(entities_with_id) > 0 ->
      %{id: "2.4", name: "Entity linking (@id)", status: :partial, score: 7, max_score: 10,
        details: "#{length(entities_with_id)} entities met @id gevonden maar geen cross-references.",
        recommendation: "Gebruik @id waarden om entities naar elkaar te laten verwijzen. Voorbeeld: een Article kan verwijzen naar de Organization auteur via @id."}

    true ->
      %{id: "2.4", name: "Entity linking (@id)", status: :fail, score: 0, max_score: 10,
        details: "Geen entities met @id gevonden.",
        recommendation: "Voeg @id toe aan je JSON-LD entities voor betere machine-leesbaarheid:\n{\"@id\": \"https://example.com/#organization\", \"@type\": \"Organization\", ...}"}
  end
end

defp find_entities_with_id(%{"@graph" => graph}) when is_list(graph) do
  Enum.filter(graph, fn entity -> Map.has_key?(entity, "@id") end)
end
defp find_entities_with_id(%{"@id" => _} = entity), do: [entity]
defp find_entities_with_id(_), do: []

defp find_cross_references(blocks) do
  all_ids = Enum.flat_map(blocks, fn block ->
    find_entities_with_id(block) |> Enum.map(& &1["@id"])
  end) |> MapSet.new()

  # Check of een entity verwijst naar een @id van een andere entity
  Enum.flat_map(blocks, fn block ->
    find_id_references(block, all_ids)
  end)
end
```

---

## Retired checkpoint 2.5: BreadcrumbList Markup

### Logica

```elixir
defp check_breadcrumb(html) do
  blocks = extract_json_ld(html)
  breadcrumbs = find_entities_of_types(blocks, ["BreadcrumbList"])

  cond do
    length(breadcrumbs) > 0 ->
      bc = List.first(breadcrumbs)
      items = Map.get(bc, "itemListElement", [])
      valid_items = Enum.filter(items, fn item ->
        Map.has_key?(item, "position") and Map.has_key?(item, "name")
      end)

      if length(valid_items) >= 2 do
        %{id: "2.5", name: "BreadcrumbList markup", status: :pass, score: 10, max_score: 10,
          details: "BreadcrumbList gevonden met #{length(valid_items)} items.",
          recommendation: nil}
      else
        %{id: "2.5", name: "BreadcrumbList markup", status: :partial, score: 5, max_score: 10,
          details: "BreadcrumbList gevonden maar met onvoldoende items (#{length(valid_items)}).",
          recommendation: "Voeg meer items toe aan de BreadcrumbList met position, name, en item (URL)."}
      end

    true ->
      %{id: "2.5", name: "BreadcrumbList markup", status: :fail, score: 0, max_score: 10,
        details: "Geen BreadcrumbList markup gevonden.",
        recommendation: "Voeg BreadcrumbList JSON-LD toe voor betere navigatie-context:\n{\"@type\": \"BreadcrumbList\", \"itemListElement\": [{\"@type\": \"ListItem\", \"position\": 1, \"name\": \"Home\", \"item\": \"https://example.com\"}]}"}
  end
end
```

---

## Checkpoint 2.6: Schema Validatie (10 punten)

### Logica

```elixir
defp check_schema_validation(html) do
  blocks = extract_json_ld(html)
  valid_blocks = Enum.filter(blocks, fn {s, _} -> s == :ok end) |> Enum.map(fn {:ok, d} -> d end)
  invalid_blocks = Enum.filter(blocks, fn {s, _} -> s == :error end)

  issues = []
  issues = issues ++ check_duplicate_types(valid_blocks)
  issues = issues ++ check_required_properties(valid_blocks)
  issues = issues ++ check_empty_values(valid_blocks)
  json_errors = length(invalid_blocks)

  total_issues = length(issues) + json_errors

  cond do
    length(blocks) == 0 ->
      %{id: "2.6", name: "Schema validatie", status: :skip, score: 0, max_score: 10,
        details: "Geen JSON-LD om te valideren.",
        recommendation: nil}

    total_issues == 0 ->
      %{id: "2.6", name: "Schema validatie", status: :pass, score: 10, max_score: 10,
        details: "Alle JSON-LD blocks passeren structurele validatie.",
        recommendation: nil}

    total_issues <= 2 ->
      %{id: "2.6", name: "Schema validatie", status: :partial, score: 5, max_score: 10,
        details: "#{total_issues} validatie-issue(s) gevonden: #{Enum.join(issues, "; ")}.",
        recommendation: "Fix de gevonden issues voor optimale machine-leesbaarheid."}

    true ->
      %{id: "2.6", name: "Schema validatie", status: :fail, score: 0, max_score: 10,
        details: "#{total_issues} validatie-issues gevonden.",
        recommendation: "Gebruik https://validator.schema.org/ om je JSON-LD te valideren en alle issues te fixen."}
  end
end

defp check_duplicate_types(blocks) do
  types = Enum.flat_map(blocks, &extract_types/1)
  duplicates = types |> Enum.frequencies() |> Enum.filter(fn {_t, count} -> count > 1 end)

  Enum.map(duplicates, fn {type, count} ->
    "Duplicate @type '#{type}' (#{count}x)"
  end)
end

@required_properties %{
  "Organization" => ~w(name url),
  "WebSite" => ~w(name url),
  "FAQPage" => ~w(mainEntity),
  "Product" => ~w(name),
  "Article" => ~w(headline),
  "LocalBusiness" => ~w(name address),
  "BreadcrumbList" => ~w(itemListElement)
}

defp check_required_properties(blocks) do
  Enum.flat_map(blocks, fn block ->
    check_block_properties(block)
  end)
end

defp check_block_properties(%{"@type" => type} = entity) when is_binary(type) do
  case Map.get(@required_properties, type) do
    nil -> []
    required ->
      missing = Enum.reject(required, fn prop -> Map.has_key?(entity, prop) end)
      if length(missing) > 0 do
        ["#{type} mist required properties: #{Enum.join(missing, ", ")}"]
      else
        []
      end
  end
end
defp check_block_properties(%{"@graph" => graph}) when is_list(graph) do
  Enum.flat_map(graph, &check_block_properties/1)
end
defp check_block_properties(_), do: []

defp check_empty_values(blocks) do
  Enum.flat_map(blocks, fn block ->
    find_empty_required_values(block)
  end)
end
```

---

## Puntenverdeling Overzicht

| ID | Checkpoint | Max | Type |
|----|-----------|-----|------|
| 2.1 | JSON-LD aanwezig | 20 | Binair + validatie |
| 2.2 | Organization / WebSite schema | 15 | Binair + properties |
| 2.3 | High-value schema types | 20 | Gradueel (aantal types) |
| 2.4 | Entity linking (@id) | 10 | Gradueel (ids + refs) |
| 2.6 | Schema validatie | 10 | Gradueel (issues) |
| 2.7 | FAQPage schema | 10 | Conditioneel op FAQ-content |
| 2.8 | Author attribution | 10 | Gradueel (JSON-LD, meta of rel) |
| 2.9 | Site-wide trust pages | 10 | Gradueel, same-origin geverifieerd |
| **Totaal** | | **105** | |

## Test Strategie

```elixir
# test/isagentready/scanning/checkers/structured_data_checker_test.exs
describe "check_json_ld_present" do
  test "pass: valid JSON-LD with schema.org context"
  test "partial: JSON-LD with invalid JSON syntax"
  test "partial: JSON-LD without schema.org context"
  test "fail: no JSON-LD script tags"
end

describe "check_identity_schema" do
  test "pass: Organization with name and url"
  test "pass: WebSite with name and url and bonus fields"
  test "partial: Organization missing url"
  test "fail: no Organization or WebSite type"
end

describe "check_high_value_types" do
  test "pass: FAQPage and Product present"
  test "partial: only Article present"
  test "fail: no high-value types"
end

describe "check_entity_linking" do
  test "pass: entities with @id and cross-references"
  test "partial: @id present but no cross-references"
  test "fail: no @id on any entity"
end

describe "check_schema_validation" do
  test "pass: all blocks valid"
  test "partial: minor issues (1-2)"
  test "fail: multiple issues"
  test "skip: no JSON-LD to validate"
end
```

_Laatste update: 2026-02-25_
