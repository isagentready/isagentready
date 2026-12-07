# Rankings Feature Specification

> Publieke ranking pagina die laat zien hoe websites scoren op AI agent readiness. Drijft organisch verkeer, stimuleert competitie, en demonstreert de waarde van de scanner.

## Routes

```elixir
# Bestaande route in router.ex
live "/rankings", RankingsLive
```

## Module

```
lib/isagentready_web/live/rankings_live.ex
```

## Overzicht

De rankings pagina toont een gerankte lijst van gescande websites, gesorteerd op overall score. Gebruikers kunnen filteren op categorie, zoeken op domein, en doorklikken naar scan resultaten.

## User Flow

```
Rankings Page
├── Header met uitleg
├── Filter bar
│   ├── Categorie filter (All, Discovery, Structured Data, etc.)
│   ├── Grade range filter (All, Green, Orange, Red)
│   └── Zoekbalk (domein)
├── Ranking tabel
│   ├── #1 stripe.com: 92: A+: 🟢
│   ├── #2 github.com: 87: A: 🟢
│   ├── #3 vercel.com: 84: A: 🟢
│   └── ... (paginated)
├── Pagination
└── CTA: "Scan your website to join the rankings"
```

## Data Source

### Scanning Context (query functies)

```elixir
defmodule Isagentready.Scanning do
  # ── Rankings Queries ────────────────────────────

  @doc "List ranked websites with their latest completed scan. Paginated."
  @spec list_rankings(keyword()) :: %{entries: [ranking_entry()], metadata: Flop.Meta.t()}
  def list_rankings(opts \\ [])

  @type ranking_entry :: %{
    rank: pos_integer(),
    website: Website.t(),
    scan: Scan.t(),
    categories: [ScanCategory.t()]
  }

  @doc "Get ranking position for a specific website."
  @spec get_rank(binary()) :: pos_integer() | nil
  def get_rank(website_id)

  @doc "Count total ranked websites."
  @spec count_ranked_websites() :: non_neg_integer()
  def count_ranked_websites()
end
```

### Query Logica

Rankings zijn gebaseerd op de meest recente completed scan per website:

```elixir
def list_rankings(opts \\ []) do
  page = Keyword.get(opts, :page, 1)
  per_page = Keyword.get(opts, :per_page, 25)
  category_filter = Keyword.get(opts, :category, nil)
  grade_range_filter = Keyword.get(opts, :grade_range, nil)
  search = Keyword.get(opts, :search, nil)

  # Subquery: meest recente completed scan per website
  latest_scans = from s in Scan,
    where: s.status == :completed,
    distinct: s.website_id,
    order_by: [desc: s.completed_at]

  query = from s in subquery(latest_scans),
    join: w in Website, on: w.id == s.website_id,
    left_join: c in ScanCategory, on: c.scan_id == s.id,
    order_by: [desc: s.overall_score, asc: w.domain],
    preload: [website: w, categories: c]

  query = if search do
    from [s, w] in query,
      where: ilike(w.domain, ^"%#{search}%")
  else
    query
  end

  query = if grade_range_filter do
    {min, max} = grade_range(grade_range_filter)
    from s in query,
      where: s.overall_score >= ^min and s.overall_score <= ^max
  else
    query
  end

  # Paginate
  offset = (page - 1) * per_page
  entries = query |> limit(^per_page) |> offset(^offset) |> Repo.all()
  total = query |> Repo.aggregate(:count)

  # Add rank numbers
  entries = entries
    |> Enum.with_index(offset + 1)
    |> Enum.map(fn {entry, rank} -> %{entry | rank: rank} end)

  %{
    entries: entries,
    metadata: %{
      total: total,
      page: page,
      per_page: per_page,
      total_pages: ceil(total / per_page)
    }
  }
end
```

## RankingsLive Implementation

```elixir
defmodule IsagentreadyWeb.RankingsLive do
  use IsagentreadyWeb, :live_view

  alias Isagentready.Scanning

  @per_page 25

  @impl true
  def mount(_params, _session, socket) do
    if connected?(socket), do: Scanning.subscribe_all()

    {:ok,
     socket
     |> assign(:page_title, "AI Readiness Rankings")
     |> assign(:filters, default_filters())
     |> assign(:search, "")
     |> assign_async(:rankings, fn -> load_rankings(default_filters()) end)}
  end

  # ── URL Parameters ─────────────────────────────

  @impl true
  def handle_params(params, _uri, socket) do
    filters = %{
      page: String.to_integer(params["page"] || "1"),
      category: params["category"],
      grade_range: params["grade_range"],
      search: params["search"] || ""
    }

    {:noreply,
     socket
     |> assign(:filters, filters)
     |> assign(:search, filters.search)
     |> assign_async(:rankings, fn -> load_rankings(filters) end, reset: true)}
  end

  # ── Events ─────────────────────────────────────

  @impl true
  def handle_event("filter", %{"category" => category}, socket) do
    params = update_filter_params(socket.assigns.filters, :category, category)
    {:noreply, push_patch(socket, to: ~p"/rankings?#{params}")}
  end

  def handle_event("filter_grade_range", %{"value" => value}, socket) do
    params = update_filter_params(socket.assigns.filters, :grade_range, value)
    {:noreply, push_patch(socket, to: ~p"/rankings?#{params}")}
  end

  def handle_event("search", %{"search" => %{"query" => query}}, socket) do
    params = update_filter_params(socket.assigns.filters, :search, query)
    {:noreply, push_patch(socket, to: ~p"/rankings?#{params}")}
  end

  def handle_event("page", %{"page" => page}, socket) do
    params = update_filter_params(socket.assigns.filters, :page, page)
    {:noreply, push_patch(socket, to: ~p"/rankings?#{params}")}
  end

  # ── PubSub ─────────────────────────────────────

  @impl true
  def handle_info({:scan_completed, _scan}, socket) do
    # Herlaad rankings als er een nieuwe scan is afgerond
    {:noreply,
     assign_async(socket, :rankings,
       fn -> load_rankings(socket.assigns.filters) end,
       reset: false)}
  end
end
```

## UI Structuur

### Filter Bar

```
┌──────────────────────────────────────────────┐
│ ┌──────────────────────────────────────────┐  │
│ │ 🔍 Search domain...                     │  │
│ └──────────────────────────────────────────┘  │
│                                              │
│ Category: [All] [Discovery] [Structured]     │
│           [Semantics] [Protocols] [Security] │
│                                              │
│ Grade: [All] [🟢 Green] [🟠 Orange] [🔴 Red] │
└──────────────────────────────────────────────┘
```

Gebruik de bestaande `tabs` component voor category filters en `search_input` voor zoeken.

### Ranking Tabel

Hergebruik de `score_list` + `score_list_item` componenten met extra kolommen:

```
┌────┬──────────────┬───────────────────────────┬───────┬───────┬────┐
│ #  │ Domain       │ Description               │ Score │ Grade │ 🔵 │
├────┼──────────────┼───────────────────────────┼───────┼───────┼────┤
│ 1  │ stripe.com   │ Payment infrastructure    │ 92    │ A+    │ 🟢 │
│ 2  │ github.com   │ Development platform      │ 87    │ A     │ 🟢 │
│ 3  │ vercel.com   │ Frontend cloud platform   │ 84    │ A     │ 🟢 │
│ 4  │ linear.app   │ Project management        │ 79    │ B     │ 🟢 │
│ 5  │ notion.so    │ Connected workspace       │ 74    │ B     │ 🟢 │
│ 6  │ shopify.com  │ E-commerce platform       │ 68    │ B     │ 🟠 │
│ ...│              │                           │       │       │    │
└────┴──────────────┴───────────────────────────┴───────┴───────┴────┘
                     Page 1 of 12 [← 1 2 3 ... 12 →]
```

Elke rij linkt naar `/scan/:id` van de meest recente scan.

### Categorie-specifieke Ranking

Als een categorie filter actief is, toon de categorie-specifieke score in plaats van overall:

```
Category: [Discovery] ← active

┌────┬──────────────┬───────────────────────────┬──────────────┬────┐
│ #  │ Domain       │ Description               │ Discovery    │ 🔵 │
├────┼──────────────┼───────────────────────────┼──────────────┼────┤
│ 1  │ stripe.com   │ Payment infrastructure    │ 95/100       │ 🟢 │
│ 2  │ docs.github  │ GitHub Docs               │ 88/100       │ 🟢 │
│ ...│              │                           │              │    │
└────┴──────────────┴───────────────────────────┴──────────────┴────┘
```

## Homepage Integratie

De HomeLive "TOP RANKINGS" sectie haalt real data op zodra de rankings beschikbaar zijn:

```elixir
# HomeLive mount: vervang @top_scans door echte data
|> assign_async(:top_scans, fn ->
  case Scanning.list_rankings(per_page: 5) do
    %{entries: entries} -> {:ok, %{top_scans: entries}}
  end
end)
```

## SEO

Rankings pagina is belangrijk voor SEO:

```elixir
# Meta tags
assign(socket, :page_title, "Measured Stable-Core Coverage Rankings")

assign(
  socket,
  :meta_description,
  "Compare measured stable-core coverage for scanned websites under the selected methodology. Static scores do not predict agent task success."
)
```

## URL Parameters

Filters worden opgeslagen in URL parameters voor deelbaarheid:

```
/rankings                          → Alle websites, pagina 1
/rankings?page=2                   → Pagina 2
/rankings?category=discovery       → Gefilterd op Discovery
/rankings?grade_range=green         → Alleen groene scores
/rankings?search=stripe            → Zoek op domein
/rankings?category=security&page=3 → Combinatie
```

## Caching Overwegingen

Rankings veranderen niet vaak: overweeg caching:

```elixir
# In Scanning context: cache rankings voor 5 minuten
# Invalideer cache bij nieuwe scan completion
def list_rankings(opts) do
  cache_key = rankings_cache_key(opts)

  case Cachex.get(:rankings_cache, cache_key) do
    {:ok, nil} ->
      result = do_list_rankings(opts)
      Cachex.put(:rankings_cache, cache_key, result, ttl: :timer.minutes(5))
      result

    {:ok, cached} -> cached
  end
end
```

> **Opmerking:** Caching is een optimalisatie voor later. Start zonder cache, voeg toe als de DB query te zwaar wordt.

## Test Strategie

```elixir
# test/isagentready_web/live/rankings_live_test.exs
describe "RankingsLive" do
  test "renders rankings table with scores"
  test "filters by category"
  test "filters by grade range"
  test "search filters by domain"
  test "pagination works"
  test "URL parameters are preserved"
  test "clicking a row navigates to scan result"
  test "empty state when no scans exist"
  test "updates on new scan completion via PubSub"
end

# test/isagentready/scanning_test.exs
describe "list_rankings/1" do
  test "returns websites ordered by overall score"
  test "uses most recent completed scan per website"
  test "filters by category score"
  test "filters by grade range"
  test "paginates correctly"
  test "search by domain (case insensitive)"
end
```

_Laatste update: 2026-02-25_
