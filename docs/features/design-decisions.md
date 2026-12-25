# Design Decisions

> Historical decision log for the superseded Elixir engine. These entries preserve rationale, but are not the
> current product contract. Use [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md)
> and the TypeScript source modules for current behavior.

## Architectuur

| Beslissing | Keuze | Toelichting |
|-----------|-------|-------------|
| Job processing | Oban (direct) | Persistence, retries, backoff, concurrency limits uit de doos |
| Scan concurrency | 5 gelijktijdige scans | Oban queue `:scanning` met `limit: 5`. Past binnen Fly.io 512MB |
| HTML parsing | Floki | Transitieve dep van Phoenix, al beschikbaar. Gebruik voor ALLE HTML/DOM parsing |
| XML parsing | SweetXml | Transitieve dep van ExAws, al beschikbaar. XPath voor sitemap XML |
| PDF generation | ChromicPDF (direct) | Inclusief Chrome binary in Docker image. Nodig voor lead magnet |
| Scan deduplicatie | 3-layer: app logic + unique index + Oban unique | Geen advisory locks (PgBouncer risico). 1 uur cooldown |
| Checker failure | Zero-scored category | A checker crash or timeout stays in the denominator; only non-applicable categories are excluded |

## URL Structuur (historical summary, current routes in `lib/isagentready_web/router.ex`)

| Route | Beschrijving |
|-------|-------------|
| `/:locale/scan/*domain_path` | Latest and immutable snapshot scan reports |
| `/:locale/rankings`, `/:locale/rankings/:industry` | Public rankings and industry filtering |
| `/:locale/compare`, `/:locale/compare/:domain_a`, `/:locale/compare/:domain_a/:domain_b` | Scan comparisons |
| `/:locale/blog`, `/:locale/blog/:slug` | Blog listing and posts |
| `/:locale/about`, `/:locale/contact`, `/:locale/privacy` | Public informational pages |
| `/:locale/developers`, `/:locale/research/state-of-agent-ready-web`, `/:locale/research/state-of-agent-ready-web/:version` | Developer and benchmark pages |
| `/:locale/monitoring`, `/:locale/monitoring/:site_id` | Browser monitoring flow |
| `/api/v1/*`, `/api/v2/*`, `/api/v1/monitoring/*` | Versioned JSON and monitoring contracts |
| `/.well-known/*`, `/a2a/v1/*`, `/mcp` | Agent discovery and protocol contracts |
| `/og/scan/:domain`, `/:locale/reports/:token`, `/health[/detailed]` | OG images, report downloads, and health checks |

### URL Routing Implicaties

`ScanLive` uses the catch-all `domain_path` route so domains can contain dots and
the immutable snapshot form can remain under the same route:

```elixir
# router.ex
live "/scan/*domain_path", ScanLive

# scan_live.ex
def mount(%{"domain_path" => domain_parts}, _session, socket) do
  case parse_domain_path(domain_parts) do
    {:latest, domain} -> mount_latest(socket, domain)
    {:snapshot, domain, scan_id} -> mount_snapshot(socket, domain, scan_id)
  end
end
```

## Internationalisatie (i18n)

| Beslissing | Keuze |
|-----------|-------|
| Aanpak | Gettext + URL path prefix (`/nl/`, `/en/`) |
| Default locale | Auto-detect via `Accept-Language` header |
| .nl domein | Redirect naar `isagentready.com/nl/` |
| Vertalingen | Recommendations, UI labels, about page content |
| Start | Engels, NL vertalingen toevoegen als Gettext infra staat |

### Router: `scope "/:locale"` Pattern

```elixir
# router.ex
scope "/:locale", IsagentreadyWeb do
  pipe_through [:browser, :set_locale]

  live "/", HomeLive
  live "/scan/*domain_path", ScanLive
  live "/rankings", RankingsLive
  # ... alle routes
end

# Redirect root naar default locale
get "/", IsagentreadyWeb.LocaleRedirectController, :index
```

### Locale Plug (voor reguliere requests)

```elixir
defmodule IsagentreadyWeb.Plugs.SetLocale do
  import Plug.Conn

  @supported_locales ~w(en nl)
  @default_locale "en"

  def init(opts), do: opts

  def call(%{path_params: %{"locale" => locale}} = conn, _opts) when locale in @supported_locales do
    Gettext.put_locale(IsagentreadyWeb.Gettext, locale)
    assign(conn, :locale, locale)
  end

  def call(conn, _opts) do
    locale = detect_locale(conn)
    Gettext.put_locale(IsagentreadyWeb.Gettext, locale)
    assign(conn, :locale, locale)
  end

  defp detect_locale(conn) do
    conn
    |> get_req_header("accept-language")
    |> parse_accept_language()
    |> Enum.find(@default_locale, fn lang -> lang in @supported_locales end)
  end
end
```

### LiveView `on_mount` Hook (voor LiveView locale persistence)

Gettext is process-based, maar LiveView mount en events draaien in aparte processen. Gebruik `on_mount` om locale in elk LiveView proces te zetten:

```elixir
defmodule IsagentreadyWeb.Hooks.SetLocale do
  import Phoenix.LiveView

  @supported_locales ~w(en nl)
  @default_locale "en"

  def on_mount(:default, %{"locale" => locale}, _session, socket) when locale in @supported_locales do
    Gettext.put_locale(IsagentreadyWeb.Gettext, locale)
    {:cont, assign(socket, :locale, locale)}
  end

  def on_mount(:default, _params, _session, socket) do
    Gettext.put_locale(IsagentreadyWeb.Gettext, @default_locale)
    {:cont, assign(socket, :locale, @default_locale)}
  end
end
```

Registreer in router:
```elixir
live_session :default, on_mount: [IsagentreadyWeb.Hooks.SetLocale] do
  # ... live routes
end
```

**Let op:** `assign_async` callbacks draaien in een apart proces. Wrap met `Gettext.with_locale/2`:
```elixir
locale = socket.assigns.locale
assign_async(socket, :data, fn ->
  Gettext.with_locale(IsagentreadyWeb.Gettext, locale, fn ->
    {:ok, %{data: fetch_data()}}
  end)
end)
```

### .nl Domain Redirect

```elixir
# In endpoint.ex of een Plug
defmodule IsagentreadyWeb.Plugs.DomainRedirect do
  import Plug.Conn

  def init(opts), do: opts

  def call(%{host: "isagentready.nl"} = conn, _opts) do
    conn
    |> put_resp_header("location", "https://isagentready.com/nl#{conn.request_path}")
    |> send_resp(301, "")
    |> halt()
  end

  def call(conn, _opts), do: conn
end
```

## Security Checker: Verwijderde Checkpoints

### Checkpoint 5.2 (HTTP→HTTPS redirect) - VERWIJDERD

Reden: vrijwel alle moderne sites gebruiken HTTPS. De extra HTTP request is het niet waard.

### Checkpoint 5.10 (Expect-CT / Certificate Transparency) - VERWIJDERD

Reden: de Expect-CT header is deprecated sinds 2021 en verwijderd uit alle major browsers (Chrome 107+). Sites penaliseren voor het ontbreken van een deprecated header is oneerlijk - elke site verloor onterecht 5 punten.

**Impact van verwijderingen 5.2, old 5.10, old 5.9:**
- Security checker had na deze verwijderingen 8 checkpoints (was 11 origineel)
- Security max_score daalde van 100 naar 80
- Referrer-Policy is hernummerd naar 5.9
- Punten worden NIET herverdeeld - de scoring normalisatie (score/max_score * 100) zorgt automatisch voor correcte schaling

### Checkpoint 5.9 (Rate Limiting Signals) - VERWIJDERD

Reden: rate limiting headers (X-RateLimit-Limit, X-RateLimit-Remaining, etc.) zijn API-signalen die actuele throttling limieten communiceren. Op een reguliere website homepage zijn ze niet relevant - de afwezigheid betekent simpelweg dat er geen per-client throttling is, wat normaal is. Sites adviseren om fake rate limiting headers toe te voegen (zonder daadwerkelijke rate limiting) is misleidend.

Dezelfde logica als bij CORS (5.7): de afwezigheid van een header is niet per definitie een probleem.

**Impact:**
- Security checker had na deze verwijdering 8 checkpoints (was 9)
- Security max_score daalde van 85 naar 80
- Checkpoint 5.10 (Referrer-Policy) is hernummerd naar 5.9
- Totaal aantal checkpoints daalt van 36 naar 35

### Checkpoint 5.8 (Permissions-Policy) - VERWIJDERD

Reden: Permissions-Policy controleert browser features (camera, microfoon, geolocatie) die niet relevant zijn voor AI agent readiness. AI agents gebruiken deze browser API's niet - het checkpoint meet alleen algemene security hygiene zonder enige AI-relevantie. De effectieve impact op de totaalscore was slechts ~0.9 punt.

**Impact:**
- Security checker heeft nu 7 checkpoints (was 8)
- Security max_score daalt van 80 naar 75
- Totaal aantal checkpoints daalt van 35 naar 34

## Security Checker: HTTPS Puntherverdeling (feb 2026)

HTTPS (5.1) is verlaagd van 25→10 punten. Analyse van de top 50 NL websites toont 100% HTTPS adoptie - het checkpoint biedt geen differentiatie meer. De vrijgekomen 15 punten zijn herverdeeld naar checkpoints die wél differentiëren:

| Checkpoint | Oud | Nieuw | Reden |
|-----------|-----|-------|-------|
| 5.1 HTTPS | 25 | 10 | 100% pass rate, geen differentiatie |
| 5.3 HSTS | 15 | 20 | ~80% pass, goede differentiatie |
| 5.4 CSP | 10 | 15 | ~50% pass, sterke differentiatie |
| 5.9 Referrer-Policy | 5 | 10 | ~60% pass, zinvolle differentiatie |

Totaal blijft 75 punten. Partial scores zijn proportioneel aangepast (HTTPS partial: 10→4, HSTS partial without subdomains: 12→16, HSTS partial short max-age: 8→10, CSP partial: 3→5).

Tevens HSTS name bug gefixt: het nil-geval gebruikte inconsistent `"HSTS"` i.p.v. `"HSTS header"`.

## Security Checker: CORS Gedragswijziging (5.7)

De afwezigheid van een `Access-Control-Allow-Origin` header was eerder gescoord als `:partial` (5/10). Dit is gewijzigd naar `:pass` (10/10).

**Reden:** Geen CORS header is de veilige browser default - cross-origin requests worden geblokkeerd tenzij expliciet toegestaan. De meeste websites serveren geen CORS headers op hun homepage en dat is correct gedrag. Sites penaliseren voor het volgen van de veilige default is oneerlijk.

**Nieuwe scoring:**
- Geen header → `:pass` (10/10) - secure default
- Specifieke origin → `:pass` (10/10)
- Wildcard `*` → `:partial` (7/10) - acceptabel voor publieke content
- Ongebruikelijke waarde → `:partial` (7/10)

## Semantics Checker: 3.4 Herontwerp - ARIA Landmarks → Accessible Landmarks & ARIA

Checkpoint 3.4 is volledig herschreven. De oude implementatie checkte alleen op expliciete `role="..."` attributen en `aria-*` attributen. Dit was fundamenteel fout:

**Probleem 1:** Semantic HTML elementen bieden implicit ARIA landmark roles (W3C "ARIA in HTML" spec). `<main>` heeft automatisch `role="main"`, `<nav>` heeft `role="navigation"`, etc. Een site die W3C best practices volgde (semantic HTML zonder redundante roles) scoorde 0/10.

**Probleem 2:** De aanbeveling zei "Add role='navigation', role='main', role='banner'" - dit schendt de First Rule of ARIA: "If you can use a native HTML element with the semantics already built in, then do so." De W3C zegt expliciet: "It is NOT RECOMMENDED for authors to set ARIA roles that match the implicit semantics."

**Probleem 3:** Crawlers die alleen ophalen verwerken fetchbare HTML en hebben geen browser-accessibility tree. Voor die toegangsvorm is het `<main>` element zelf het structurele signaal. Browseragents kunnen daarnaast een accessibility tree en screenshots gebruiken.

**Nieuwe aanpak:**
- Herken semantic HTML elementen als landmarks (banner, navigation, main, contentinfo, complementary)
- Herken expliciete ARIA roles als alternatief (voor sites die divs+roles gebruiken)
- Deduplicate: `<nav role="navigation">` telt als 1 navigation landmark
- Check separaat op additionele ARIA attributen die echte waarde toevoegen (aria-label, aria-live, aria-expanded, aria-current, aria-describedby, aria-labelledby, aria-hidden)
- Aanbevelingen raden NOOIT redundante roles aan - altijd semantic HTML eerst

**Scoring:**
- 3+ landmarks + 1+ additive ARIA → pass (10)
- 3+ landmarks, geen ARIA → partial (7)
- 1+ landmark + 1+ additive ARIA → partial (5)
- 1+ landmark of 1+ ARIA → partial (3)
- Niets → fail (0)

## Semantics Checker: 3.7 Score Cap

Checkpoint 3.7 (Descriptive link texts) kon in het `:partial` geval toch de volle score (10/10) toekennen wanneer de ratio hoog genoeg was (bijv. 96% descriptieve links → `round(0.96 * 10)` = 10). Dit is contradictoir - een `:partial` status met een perfecte score.

**Fix:** `score = if status == :partial, do: min(raw_score, 9), else: raw_score`

Partial status kan nu maximaal 9/10 scoren. Dit voorkomt verwarring in de UI waar `:partial` met volle punten misleidend is.

## Letter Grade / Score Color Alignment

De letter grade grenzen zijn aangepast om overeen te komen met de score kleur grenzen. Voorheen kon een site met score 65 een "B" grade krijgen (klinkt goed) maar een oranje kleur (klinkt slecht). Dit is verwarrend.

**Oud:**
- C: 40-59, B: 60-79

**Nieuw:**
- C: 40-69, B: 70-79

Nu geldt: groen = B of hoger, oranje = C of lager. De mapping is consistent:
- Red (0-39) = F, D
- Orange (40-69) = C
- Green (70-100) = B, A, A+

## Scanner: Error Checkpoint ID

Wanneer een checker crasht of timed out, wordt een placeholder error checkpoint aangemaakt. Het ID hiervan was `"X.0"` (bijv. `"4.0"`) wat een geldig checkpoint ID leek maar nooit in de specs stond. Dit is gewijzigd naar `"X.error"` (bijv. `"4.error"`) en `max_score` is op 0 gezet (het phantom checkpoint vertegenwoordigt geen echte punten).

## Scan Resultaat Pagina

### Score Display

Toon alles:
- Overall score (groot getal)
- Letter grade (badge)
- Score kleur (groen/oranje/rood)
- Gewogen bijdrage per categorie (visueel: hoe elke categorie bijdraagt aan het totaal)
- Delta vs gemiddelde ("+12 boven gemiddeld")
- Score trend sparkline (als er eerdere scans zijn)

### Score History

Gebruik bestaande chart componenten:
- `sparkline` - kleine trend in de score card
- `line` chart - grotere trend op history pagina
- `radar` chart - categorie vergelijking over tijd
- Per-categorie score delta met groene/rode pijltjes

### Rescan

Rescan is **alleen beschikbaar voor leads** (na email invoer). Dit stimuleert lead capture. De knop is zichtbaar maar disabled met tooltip "Enter your email to unlock rescanning".

### Queue Positie

Als alle 5 Oban slots bezet zijn, toon: "Your scan is #3 in queue". Update real-time via PubSub als de positie verandert.

### Error State

Bij fetch failure toon:
1. Foutmelding met reden (DNS error, timeout, connection refused)
2. Suggesties ("Controleer of het domein correct is", "De site kan tijdelijk onbereikbaar zijn")
3. Partial resultaat als sommige checks wel gelukt zijn

## Sharing

### Open Graph Tags

Dynamische OG tags op scan resultaat pagina:

```elixir
# In ScanLive
assign(socket, :og_tags, %{
  title: "#{domain} - AI Readiness Score: #{score}/100 (#{grade})",
  description: "#{domain} scored #{score}/100 on AI agent readiness. See the full breakdown across 5 categories.",
  image: ~p"/og/scan/#{domain}",
  url: ~p"/en/scan/#{domain}"
})
```

### Embeddable Badge

An embeddable badge endpoint is not currently served. The supported social
sharing asset is the PNG returned by `/og/scan/:domain`.

## Recommendations

Alle checkpoint recommendations bevatten:
1. **Tekst** - wat is het probleem en waarom is het belangrijk
2. **Code snippet** - exacte HTML/config die toegevoegd moet worden
3. **Link** - naar externe documentatie (schema.org, llmstxt.org, OWASP, etc.)

Voorbeeld:
```
❌ llms.txt niet gevonden

Maak een /llms.txt aan die je website beschrijft voor LLMs.

```text
# Website Naam
> Korte beschrijving van je website

## Secties
- [Pagina](https://example.com/pagina): beschrijving
```

📖 Meer info: https://llmstxt.org/
```

## Email

| Setting | Waarde |
|---------|--------|
| From address | `hello@isagentready.com` |
| From name | `IsAgentReady` |
| Adapter (dev) | Swoosh.Adapters.Local |
| Adapter (prod) | Swoosh.Adapters.Resend |

## Pre-Seed Rankings

### Aanpak
- Mix task: `mix seed.rankings`
- 50-100 Nederlandse websites uit verschillende sectoren
- Focus op NL markt: e-commerce, tech, overheid, media, finance

### Categorieën voor Pre-Seed

| Sector | Voorbeelden |
|--------|-------------|
| E-commerce | bol.com, coolblue.nl, ah.nl, zalando.nl |
| Tech/SaaS | adyen.com, messagebird.com, elastic.co, miro.com |
| Finance | ing.nl, rabobank.nl, bunq.com, mollie.com |
| Media | nos.nl, nu.nl, rtl.nl, telegraaf.nl |
| Overheid | rijksoverheid.nl, amsterdam.nl, kvk.nl |
| Reizen | booking.com, klm.nl, transavia.com |
| Telecom | kpn.nl, t-mobile.nl, ziggo.nl |
| Recruitment | indeed.nl, linkedin.com, werkenbijdefensie.nl |
| Internationaal (referentie) | stripe.com, github.com, vercel.com, openai.com |

### Mix Task

```elixir
defmodule Mix.Tasks.Seed.Rankings do
  use Mix.Task

  @websites [
    "bol.com", "coolblue.nl", "ah.nl", ...
  ]

  def run(_args) do
    Mix.Task.run("app.start")

    for domain <- @websites do
      IO.puts("Scanning #{domain}...")
      case Isagentready.Scanning.start_scan("https://#{domain}") do
        {:ok, scan} -> IO.puts("  → Scan #{scan.id} created")
        {:error, reason} -> IO.puts("  → Error: #{inspect(reason)}")
      end
      # Wacht even tussen scans om beleefd te zijn
      Process.sleep(2_000)
    end
  end
end
```

## About Pagina

Inhoud:
1. **Intro** - Wat is AI agent readiness en waarom is het belangrijk
2. **Methodologie** - Hoe we scoren, de 5 categorieën, gewichten, bronnen
3. **Team** - Wie erachter zit
4. **FAQ** - Veelgestelde vragen
5. **Contact** - hello@isagentready.com

## Scan Privacy

- **Nu:** Alle scans zijn publiek en verschijnen in rankings
- **Later:** Optie voor privé scans (niet in rankings, niet indexeerbaar)

---

## Beslissingen Spec Review (2026-02-26)

> Historical notes from the 2026-02-26 spec review. The current canonical
> contract lives in the scanner and scoring specifications and the referenced
> source modules.

### 1. Checkpoint Count: 70

Het huidige scannercontract bevat **77** geregistreerde checkpoints. Discovery heeft 15 checkpoints, Structured Data 8, Semantics 14, Agent Protocols 28 en Security 12. Training Exposure heeft daarnaast 5 niet-gescoorde informational checks. `Scanning.Scoring.category_checkpoint_counts/0` is de bron van waarheid voor productcopy en tests. Applicability bepaalt hoeveel core-checkpoints voor een concrete site in de noemer vallen.

### 2. URL & Domein Normalisatie

| Regel | Voorbeeld |
|-------|-----------|
| Lowercase | `Example.COM` → `example.com` |
| www stripping | `www.example.com` → `example.com` |
| Protocol stripping | `https://example.com` → `example.com` (als domein) |
| Path stripping | `https://example.com/path?q=1` → domein = `example.com`, url = `https://example.com/` |
| Poort en user info | `https://example.com:8443/404` → url = `https://example.com/` |
| Schema | Blijft zoals ingevoerd (`http` of `https`, lowercase) |
| Scan target | Altijd de origin van de website: `{schema}://{domain}/` |

`websites.url` bevat alleen de origin. Een URL met een pad wordt genormaliseerd, niet
geweigerd: bezoekers plakken vaak een volledige pagina-URL, en de scan meet altijd de
homepage. Zo bepaalt de eerste inzender van een domein niet wat latere publieke scans en
de rankings meten. Migratie `20261001120000_normalize_website_urls_to_origin` zet
bestaande rijen om; de down-stap herstelt de oude paden bewust niet.

```elixir
defp normalize_domain(url) do
  url
  |> URI.parse()
  |> Map.get(:host, url)
  |> String.downcase()
  |> String.trim_leading("www.")
end
```

### 3. Cooldown: Leads Hebben OOK Cooldown

De 1-uur cooldown geldt voor iedereen, inclusief leads. Leads hebben wel exclusief toegang tot de rescan knop, maar kunnen niet vaker dan 1x per uur scannen.

### 4. Weight Redistribution: Largest Remainder Method

Bij afronding van herverdeelde gewichten gebruiken we de **largest remainder method** zodat het totaal altijd exact 100 is:

1. Bereken exacte gewichten: `exact = weight / total_present * 100`
2. Neem de floor van elke waarde
3. Verdeel de resterende punten (100 - sum_floors) over de categorieën met de grootste decimale rest

### 5. SSL Validatie: Ongeldige Certs = Failed Scan

Sites met een ongeldig SSL certificaat kunnen niet gescand worden (Req faalt). Dit resulteert in een `:failed` scan met `error_message: "SSL certificate error"`. We relaxen Req's SSL verificatie NIET.

Rationale: HTTPS met geldig certificaat is een absolute baseline. Sites zonder gelden terecht als niet-scanbaar.

### 6. Discovery 1.2: AI Crawler Scoring Fix

De scoring voor de "mix" case moet **alle effectief toegestane agents** tellen, niet alleen expliciet allowed. Als wildcard `*` toestaat en een agent niet expliciet blocked is, telt die als allowed.

Herziene logica:
- Tel per AI agent of die effectief allowed is (expliciet Allow, OF wildcard Allow zonder specifieke Disallow)
- Score = `round(effectively_allowed / total_ai_agents * 20)`
- Expliciet Allow geeft extra credit t.o.v. impliciet allowed via wildcard

### 7. HTML Parsing: Floki + SweetXml + Jason

Floki is al een transitieve dependency van Phoenix - voeg expliciet toe aan mix.exs zodat we er direct van afhangen.

**Floki** voor ALLE HTML/DOM parsing:
- OG tags, Twitter Cards, canonical, meta robots
- JSON-LD extractie: `Floki.find(html, "script[type='application/ld+json']")` → `Jason.decode!/1`
- Heading hierarchy, semantic HTML tags, ARIA attributen
- Image alt text, form labels, anchor teksten

**SweetXml** (al in deps via ExAws) voor XML:
- Sitemap XML parsing met XPath: `SweetXml.xpath(xml, ~x"//url/loc/text()"sl)`
- Sitemap index parsing

**Jason** (al in deps via Phoenix) voor JSON:
- JSON-LD parsing na extractie uit HTML
- `/.well-known/` endpoint responses
- OpenAPI/Swagger specs

**Plain string parsing** (geen regex) voor:
- robots.txt: line-by-line `String.split/2` + `String.starts_with?/2`
- HTTP header values: `String.split/2`

**Geen regex voor:**
- HTML tag extractie (gebruik Floki)
- XML parsing (gebruik SweetXml)
- JSON parsing (gebruik Jason)

### 8. Queue Positie: Telemetry-Driven + Polling Fallback

Gebruik Oban telemetry events (`[:oban, :job, :start/stop/exception]`) om PubSub broadcasts te triggeren op een `"scanning:queue"` topic. LiveViews subscriben en re-queryen hun positie. Fallback: 10s poll interval als safety net.

Implementatie:
- `Isagentready.Scanning.QueueTracker` - telemetry handler, broadcast naar PubSub
- `Scanning.get_queue_position/1` - query `oban_jobs` tabel
- `Scanning.subscribe_queue/0` - subscribe op queue topic
- Attach in `Application.start/2` na supervision tree start

### 9. PDF Rapport: Light Theme

PDF rapporten gebruiken een **light theme** (witte achtergrond, donkere tekst). Consistent branding via accent kleuren (groen/oranje/rood voor scores), maar optimaal leesbaar op papier en scherm.

### 10. OG Image Generatie: ChromicPDF screenshot (current replacement for the old Resvg plan)

The current public endpoint is:

| Endpoint | Format | Gebruik |
|----------|--------|---------|
| `/og/scan/:domain[?scan_id=:scan_id]` | PNG (1200x630) | Open Graph social sharing image |

OG images are rendered from the HTML template in
`Isagentready.Scanning.OgImageGenerator` and converted to PNG with
`ChromicPDF.capture_screenshot/2`. The controller caches successful images and
serves `priv/static/images/og-default.png` when generation is unavailable.
`@resvg/resvg-js` and the abandoned SVG-to-PNG path were removed; see the
current generator and `Isagentready.ChromicPDFConfig` for implementation details.

### 11. Partial Results: Status `:completed` met Degraded Flag

Als sommige checkers falen maar minstens 1 slaagt:
- Scan status = `:completed` (niet `:failed`, niet nieuw `:partial`)
- De foutcategorie blijft met nulscore in de categorienoemer; alleen niet-toepasselijke categorieën vallen buiten de gewichtsnoemer
- De fout wordt als error-checkpoint bewaard zodat de oorzaak zichtbaar blijft
- UI toont welke categorieën ontbreken met een melding

Als ALLE checkers falen: status = `:failed`.
Als fetch_page faalt: status = `:failed` (geen checkers draaien).

### 12. Scan Deduplicatie: 3-Layer Defense (Geen Advisory Locks)

Voorkom dubbele scans via drie lagen. Géén advisory locks - die zijn onbetrouwbaar met PgBouncer in transaction mode.

**Laag 1: Application logic (primair)**
```elixir
def start_scan(url) do
  domain = normalize_domain(url)

  Repo.transaction(fn ->
    {:ok, website} = find_or_create_website(domain)

    # Check voor lopende of recente scan
    case get_active_or_recent_scan(website.id) do
      %Scan{status: status} = existing when status in [:pending, :running] ->
        existing  # Hergebruik lopende scan

      %Scan{status: :completed, completed_at: completed_at} = existing ->
        if DateTime.diff(DateTime.utc_now(), completed_at, :minute) < 60 do
          Repo.rollback({:cooldown, existing})
        else
          create_and_enqueue_scan(website)
        end

      nil ->
        create_and_enqueue_scan(website)
    end
  end)
end
```

**Laag 2: Partial unique DB index (database safety net)**
```elixir
# Migration
create unique_index(:scans, [:website_id],
  where: "status IN ('pending', 'running')",
  name: :scans_website_id_active_unique)
```
Voorkomt dat twee pending/running scans voor dezelfde website bestaan, zelfs bij race conditions.

**Laag 3: Oban unique (belt-and-suspenders)**
```elixir
use Oban.Worker,
  queue: :scanning,
  max_attempts: 3,
  unique: [
    period: 3600,
    keys: [:website_id],
    states: [:available, :scheduled, :executing]
  ]
```
Oban weigert dubbele jobs voor dezelfde website binnen 1 uur.

### 13. Sitemap: Alleen Standaard Paden

We fetchen alleen sitemaps op standaard locaties (`/sitemap.xml`, `/sitemap_index.xml`). Sitemaps op niet-standaard paden die in robots.txt staan worden NIET apart gefetcht - we checken alleen of de robots.txt `Sitemap:` directive aanwezig is als positief signaal.

Rationale: extra HTTP requests voor onbekende paden is onvoorspelbaar. Een LLM zou ook alleen de standaard locaties checken.

### 14. Rankings: Categorie-specifieke Sortering

Bij category filter:
- Sorteer op die categorie's genormaliseerde score (niet overall)
- Toon zowel de categorie score als de overall score in de tabel
- Category score is de primaire kolom, overall score als secondaire kolom

Query: join op `scan_categories` met `where category == filter`, `order_by [desc: normalized_score]`.

### 15. Rescan Flow: Nieuwe Scan Vervangt Direct

Bij rescan:
1. Nieuwe scan wordt aangemaakt (status: `:pending`)
2. `get_latest_scan_by_domain` retourneert de nieuwste scan, ongeacht status
3. ScanLive toont direct de progress state van de nieuwe scan
4. Als de nieuwe scan faalt: UI toont de failed state met retry knop
5. The scan result page shows available history; there is no separate history route.

Een vorige completed scan blijft beschikbaar via
`/:locale/scan/example.com/snapshots/:scan_id`.

### 16. `started_at` Timing

`started_at` wordt gezet wanneer `ScanJob.perform/1` begint (= wanneer Oban de job oppakt), NIET bij `create_scan`. Dit meet de werkelijke scan duur exclusief queue wachttijd.

```elixir
# In ScanJob.perform/1:
{:ok, scan} = Scanning.update_scan(scan, %{status: :running, started_at: DateTime.utc_now()})
```

### 17. ChromicPDF Testing: Behaviour + Mock

- Definieer `Isagentready.PDF.Renderer` behaviour met `render_to_pdf/2` callback
- Prod: `Isagentready.PDF.ChromicRenderer` (wraps ChromicPDF)
- Test: `Isagentready.PDF.MockRenderer` (retourneert dummy PDF binary)
- Config swap via `config :isagentready, :pdf_renderer, MockRenderer` in test.exs
- ChromicPDF wordt NIET gestart in test env (`config :isagentready, :start_chromic_pdf, false`)
- Optionele `@tag :chrome` integration tests, auto-excluded als Chrome binary niet beschikbaar
- `test_helper.exs` checkt `System.find_executable("chromium")` voor conditional exclusion

### 18. Internationalisatie: Vanaf Launch

i18n is in scope vanaf launch. Alle user-facing teksten gaan door Gettext:
- UI labels en navigatie
- Checker recommendations en details
- Error messages en flash messages
- About page content
- Email templates

Gettext infra wordt opgezet in Fase 2 (als onderdeel van de checker implementatie), zodat alle recommendation teksten direct vertaalbaar zijn.

Locale routing (`/nl/`, `/en/`) wordt opgezet in Fase 3 (router setup, ISA-23).

Default: Engels. Nederlandse vertalingen worden parallel aangemaakt.

---

## Technische Keuzes Team Review (2026-02-26)

> Vastgesteld na team review van alle technische beslissingen. Focus: native Elixir, officiële packages, geen regex.

### 19. ScanJob: Selective Retry

De huidige `ScanJob` retourneert altijd `:ok`, waardoor Oban retries dode code zijn. Herzien:

```elixir
@impl Oban.Worker
def perform(%Oban.Job{args: %{"scan_id" => scan_id}}) do
  scan = Scanning.get_scan(scan_id)

  case Scanner.run(scan) do
    {:ok, _scan} ->
      :ok

    # Transient errors → retry (Oban exponential backoff)
    {:error, %Req.TransportError{}} ->
      {:error, "Transport error - will retry"}

    {:error, :timeout} ->
      {:error, "Timeout - will retry"}

    # Permanent errors → discard (geen retry)
    {:error, :invalid_url} ->
      Scanning.fail_scan(scan, "Invalid URL")
      {:discard, "Invalid URL"}

    {:error, %{status: status}} when status in [403, 404, 410, 451] ->
      Scanning.fail_scan(scan, "HTTP #{status}")
      {:discard, "HTTP #{status}"}

    {:error, reason} ->
      Scanning.fail_scan(scan, reason)
      {:discard, inspect(reason)}
  end
end
```

### 20. SSL Check: Direct `:ssl.connect/4`

Req biedt geen toegang tot SSL certificaat informatie. Gebruik Erlang's `:ssl` module direct:

```elixir
defp check_ssl_cert(host) do
  host_charlist = String.to_charlist(host)

  case :ssl.connect(host_charlist, 443, [verify: :verify_peer, cacerts: :public_key.cacerts_get()], 5_000) do
    {:ok, ssl_socket} ->
      {:ok, cert_info} = :ssl.peercert(ssl_socket)
      :ssl.close(ssl_socket)
      {:ok, parse_cert(cert_info)}

    {:error, reason} ->
      {:error, reason}
  end
end
```

Dit wordt gebruikt door SecurityChecker voor checkpoint 5.1 (HTTPS + valid cert).

### 21. HTTP Client: Req met Custom Steps

Req 0.5.17 is bevestigd als beste keuze. Enkele nuances:

- **Redirect tracking**: Req volgt redirects maar biedt geen redirect history. Custom step nodig:
  ```elixir
  defp track_redirects(request) do
    {request, fn {:redirect, redirect_request, response} ->
      redirects = redirect_request.private[:redirects] || []
      redirect_request = Req.Request.put_private(redirect_request, :redirects, [response.headers["location"] | redirects])
      {:redirect, redirect_request, response}
    end}
  end
  ```

- **Headers**: Req lowercased headers automatisch - geen normalisatie nodig
- **Body size limiting**: Req biedt geen built-in size limit. Gebruik `into: :self` streaming voor grote responses:
  ```elixir
  Req.get!(url, into: :self, receive_timeout: 15_000)
  ```

- **Testing**: `Req.Test.stub/2` voor unit tests (geen echte HTTP calls)

### 22. Gettext: Checker Recommendations Domain

Checker recommendations en details gebruiken een apart Gettext domain `"checkers"`:

```elixir
# In checker modules:
import IsagentreadyWeb.Gettext

# Recommendations:
dgettext("checkers", "Add a robots.txt file to control how AI crawlers access your site.")

# Details:
dgettext("checkers", "Found %{count} AI-specific directives", count: count)
```

Dit houdt de PO files beheerbaar - UI strings in `default.po`, checker teksten in `checkers.po`.

**Vertaalsleutels opslaan, vertalen bij render:**
Checkers slaan recommendation keys op in de database (Engels). Vertaling gebeurt in de LiveView template met `dgettext/3`. Dit voorkomt dat we de locale moeten weten op het moment van scannen.

### 23. URL Normalisatie: www-stripping

Voeg www-stripping toe aan `normalize_uri/1` in Website schema:

```elixir
defp normalize_domain(url) do
  url
  |> URI.parse()
  |> Map.get(:host, url)
  |> String.downcase()
  |> String.trim_leading("www.")
end
```

`www.example.com` en `example.com` worden als dezelfde website behandeld.

### 24. Concurrent Resource Fetching

Resource fetches (robots.txt, sitemap, well-known endpoints) parallel via `Task.async_stream/3`:

```elixir
def fetch_resources(base_url, paths) do
  paths
  |> Task.async_stream(
    fn path -> {path, fetch_resource(base_url, path)} end,
    max_concurrency: 8,
    timeout: 10_000,
    on_timeout: :kill_task
  )
  |> Enum.reduce(%{}, fn
    {:ok, {path, result}} -> Map.put(acc, path, result)
    {:exit, _} -> acc
  end, %{})
end
```

Max 8 concurrent requests per scan, 10s timeout per resource.

### 25. Fetchbare HTML als bewust scanperspectief

Onze scanner analyseert de initiële HTML-response zonder JavaScript uit te voeren. Dit is een bewuste en afgebakende meetlaag: fetchbare HTML blijft belangrijk voor crawlers die alleen ophalen, niet-gerenderde retrieval en robuuste progressive enhancement. De scanner simuleert niet iedere browseragent.

**Achtergrond:**
- AI-systemen gebruiken verschillende toegangsvormen. Moderne browseragents kunnen de DOM, accessibility tree en screenshots combineren.
- Googlebot voert JavaScript uit in een headless Chromium-renderer, maar Google waarschuwt dat rendering kan mislukken en dat niet alle bots JavaScript uitvoeren.
- Betekenisvolle initiële HTML voorkomt dat kerncontent afhankelijk is van een renderwachtrij, JavaScript of aanvullende resources.

**Implicatie voor scoring:**
- Checkpoint 3.1 meet of kerncontent in de initiële HTML beschikbaar is.
- JSON-LD die alleen via JavaScript wordt geïnjecteerd, is niet zichtbaar in deze fetchbare HTML-laag.
- Een lage score betekent een zwakke fetchbare basis. Het betekent niet dat de pagina voor iedere browseragent onzichtbaar is.
- SSR, SSG of een gelijkwaardige server-gerenderde basis blijft de betrouwbaarste aanbeveling voor brede beschikbaarheid.

**Waarom geen headless browser in deze check:**
- Een fetch zonder rendering is snel, deterministisch en direct vergelijkbaar tussen websites.
- Headless rendering meet een andere toegangsvorm en vraagt een aparte test voor interactieve gebruikersroutes.
- De huidige score blijft daardoor expliciet een fetchbare-HTML-signaal en geen volledige simulatie van alle agents.

**Primaire bronnen:**
- [web.dev: Build agent-friendly websites](https://web.dev/articles/ai-agent-site-ux)
- [Google Search Central: Understand JavaScript SEO Basics](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics)
- [Google Search Central: Dynamic Rendering as a workaround](https://developers.google.com/search/docs/crawling-indexing/javascript/dynamic-rendering)

## llms.txt Scoring

The current registry keeps checkpoint 1.4 at a maximum of 15 points and marks
it `Emerging`. Its result is bonus evidence, not stable-core evidence, so it is
visible in reports and recommendations but cannot change the headline score,
letter grade, rankings, or monitoring thresholds. The maximum is a product
weight for the emerging component, not evidence that providers officially
consume `llms.txt` or that it improves citations.

This distinction is implemented by `Isagentready.Scanning.Methodology` and
`Isagentready.Scanning.Scoring`; update those modules and
`scanner-specification.md` together if the registry or score role changes.

## Methodology and report contract decisions (2026-08-24)

### Stable core, bonus and informational evidence

The headline score, grade and rankings use only applicable Standard and Supported checkpoints.
Emerging evidence is reported as bonus adoption and Experimental evidence as informational. These
components never change the headline score. Each scan persists its methodology version, score
components and detected surface classification so public reports never reinterpret old scans with
the current registry.

Category weights are renormalized only across categories with applicable stable-core evidence. A
checker crash or timeout remains in the denominator as a zero-scored category with its original
maximum. Technical failure therefore cannot improve a site's score.

### Canonical report and snapshot comparability

`Scanning.PublicReport` owns the public score, issue ordering, methodology and canonical report and
snapshot URLs. HTML, Markdown, JSON API, both MCP eras, A2A and PDF input use that projection.
Historic scans are immutable. Deltas are comparable only when methodology versions match. Browser
journeys are qualitative, carry their own observation timestamps and stay outside scoring. Live
browser evidence is exposed on the mutable latest report only. Immutable snapshot HTML and Markdown
exclude it, so evidence arrival and retention cleanup cannot mutate a historical snapshot URL.

### Runtime safety boundaries

Runtime verification is credential-free, read-only, same-origin or protected by the existing SSRF
boundary, byte-bounded and time-bounded. OpenAPI verification selects at most one documented safe
unauthenticated GET without path parameters, required inputs or a request body. MCP verification
performs discovery, initialization, listing and one randomized invalid method only. It never calls
a tool or reads an advertised resource. Missing-path checks use a randomized same-origin URL and
require a genuine 404 or 410. Sitemap and llms.txt link checks sample bounded same-origin targets.
Browser form tasks inspect safe same-origin GET and declarative WebMCP metadata in an isolated world.
They never read or assign current field values, invoke page-defined accessors, dispatch events,
reset forms or submit them.

### Dual-era MCP delivery

The public IsAgentReady MCP endpoint supports stateless `2026-07-28` and session-oriented legacy
`2025-03-26`. Report tools return `structuredContent` alongside a bounded, null-stripped text
block, and omit `outputSchema` from `tools/list` to keep discovery compact. `resources/list` and
`resources/read` expose the fixed `ui://isagentready/score-report.html` App. The App is
dependency-free and contains no remote scripts or dynamic network access.

### Discoverability observations

Owner-authorized discoverability imports are provider-neutral, experimental and non-scored. They
appear only in private outcome timelines and descriptive before-and-after associations. Every
association keeps `causal_claim: false`; no report claims that a readiness change caused a provider
observation, ranking, citation or traffic result.

### WebMCP manifest checkpoints retired

Methodology `2026-08-27` retires checkpoints 4.2 (WebMCP manifest at `/.well-known/webmcp.json`)
and 4.8 (manifest tool schema quality), and drops the page-level `<script id="webmcp">` manifest as
a legacy signal for 4.1. Research on 2026-08-27 found no manifest in the W3C WebMCP draft, its
declarative explainer or the Chrome developer guide; ChatGPT's site tools documentation does not
read one; Cloudflare's competing scanner reads `modelContext` in a headless browser; and the Shopify
and OpenAI deployments publish none. The format only existed in third-party blogs and tools. The
registry keeps both ids as retired so reports stored under `2026-08-25` and `2026-08-24` still
resolve; the scanner no longer emits them and the site no longer serves `/.well-known/webmcp`.

_Laatste update: 2026-08-27_
