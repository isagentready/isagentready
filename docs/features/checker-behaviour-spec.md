# Checker Behaviour Specification

> **Historical note:** This document describes the superseded Elixir checker behaviour. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Gedeelde behaviour die alle 5 checkers implementeren. Definieert het contract tussen de Scanner orchestrator en individuele checkers.

## Module

```
lib/isagentready/scanning/checkers/checker.ex
```

## Behaviour Definition

```elixir
defmodule Isagentready.Scanning.Checkers.Checker do
  @moduledoc "Behaviour for scanner checkers. Each checker implements one scoring category."

  @type scan_data :: %{
    url: String.t(),
    page: Isagentready.Scanning.Fetcher.fetch_result(),
    resources: %{String.t() => {:ok, Isagentready.Scanning.Fetcher.fetch_result()} | {:error, term()}}
  }

  @type checkpoint_result :: %{
    id: String.t(),
    name: String.t(),
    status: :pass | :partial | :fail | :skip,
    score: non_neg_integer(),
    max_score: non_neg_integer(),
    details: String.t(),
    reason_code: String.t() | nil,
    observed: map(),
    recommendation: String.t() | nil
  }

  @type checker_result :: %{
    category: atom(),
    score: non_neg_integer(),
    max_score: non_neg_integer(),
    checkpoints: [checkpoint_result()]
  }

  @doc "Run all checkpoints for this category and return aggregated results."
  @callback check(scan_data()) :: checker_result()
end
```

## Implementatie Pattern

Elke checker volgt hetzelfde patroon:

```elixir
defmodule Isagentready.Scanning.Checkers.ExampleChecker do
  @behaviour Isagentready.Scanning.Checkers.Checker

  @impl true
  def check(%{url: url, page: page, resources: resources}) do
    checkpoints = [
      check_something(page),
      check_something_else(resources),
      # ...
    ]

    %{
      category: :example,
      score: Enum.sum(Enum.map(checkpoints, & &1.score)),
      max_score: Enum.sum(Enum.map(checkpoints, & &1.max_score)),
      checkpoints: checkpoints
    }
  end

  # Private checkpoint functions die elk een checkpoint_result() retourneren
  defp check_something(page) do
    %{
      id: "X.1",
      name: "Something",
      status: :pass,
      score: 10,
      max_score: 10,
      details: "Found something good.",
      recommendation: nil
    }
  end
end
```

## Reason codes en observed

Elke tak die `:fail` of `:partial` teruggeeft, zet twee velden voor machine clients:

- `reason_code`: een stabiele snake_case-code, bijvoorbeeld `robots_txt_missing` of `agent_card_invalid_json`.
- `observed`: een JSON-map met de gemeten waarden, bijvoorbeeld `url`, `http_status`, aantallen en ratio's.

`details` en `details_bindings` blijven de tekst voor de UI. Een `:pass` of `:skip` heeft geen `reason_code`.
`Scanning.save_scan_results/2` slaat beide velden op in `scan_checkpoints`. De catalogus geeft ze terug in
`failure.reason_code` en `failure.observed`; een oude rij zonder code krijgt `unspecified` en `%{}`.
Met `Helpers.reason_code/2` krijgt een berekende status alleen bij fail of partial een code.

`test/isagentready/scanning/checkers/reason_code_test.exs` leest de checkerbron en draait de checkers op vaste
pagina's. Een nieuwe tak zonder `reason_code` laat de test falen.

## Checkpoint Status Semantiek

| Status | Betekenis | Score |
|--------|-----------|-------|
| `:pass` | Checkpoint volledig geslaagd | `max_score` (of dichtbij) |
| `:partial` | Gedeeltelijk geslaagd | Tussenliggende score |
| `:fail` | Niet geslaagd | 0 |
| `:skip` | Niet van toepassing | 0 (maar telt niet als failure in UI) |

## Checkers Overzicht

| Module | Categorie | Gewicht | Checkpoints | Spec |
|--------|-----------|---------|-------------|------|
| `DiscoveryChecker` | `:discovery` | 30% | 15 (1.1-1.15) | [checker-discovery-spec.md](checker-discovery-spec.md) |
| `StructuredDataChecker` | `:structured_data` | 20% | 8 active | [checker-structured-data-spec.md](checker-structured-data-spec.md) |
| `SemanticsChecker` | `:semantics` | 20% | 14 | [checker-semantics-spec.md](checker-semantics-spec.md) |
| `AgentProtocolChecker` | `:agent_protocols` | 15% | 28 active | [checker-agent-protocols-spec.md](checker-agent-protocols-spec.md) |
| `SecurityChecker` | `:security` | 15% | 12 (5.1, 5.3-5.7, 5.9-5.14) | [checker-security-spec.md](checker-security-spec.md) |
| **Totaal** | | **100%** | **77** | |

> **Let op:** Checkpoint 5.2 is verwijderd. Zie [design-decisions.md](design-decisions.md).

## Shared Helpers

Veelgebruikte functies die meerdere checkers nodig hebben, centraliseer in een helper module:

```elixir
defmodule Isagentready.Scanning.Checkers.Helpers do
  @moduledoc "Shared utilities for scanner checkers."

  @doc "Extract body content, stripping scripts and styles."
  def extract_visible_text(html)

  @doc "Check if a resource response indicates success (200 + non-empty body)."
  def resource_ok?(resource_result)

  @doc "Get resource body if available, nil otherwise."
  def resource_body(resource_result)

  @doc "Parse a resource as JSON, return {:ok, data} or {:error, reason}."
  def parse_json_resource(resource_result)

  @doc "Check if response body looks like an HTML error page."
  def is_html_error_page?(body)
end
```

_Laatste update: 2026-09-03_
