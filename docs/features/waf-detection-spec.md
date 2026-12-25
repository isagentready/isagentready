# WAF / Bot Protection Detection Specification

> **Historical note:** This document describes the superseded Elixir WAF detection specification. For the current `2027-01` TypeScript access gate and scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Detecteert WAF- en botbescherming die AI agents en crawlers blokkeert. Onderdeel van de Scanner orchestrator: geen eigen checker, maar een pre-flight check die bij elk scan-resultaat wordt meegegeven.

## Context & Rationale

Steeds meer websites gebruiken WAF-oplossingen (Web Application Firewalls) en bot protection services die geautomatiseerd verkeer blokkeren met JavaScript challenges, CAPTCHAs of rate limiting. Wanneer een AI agent of crawler zo'n challenge-pagina ontvangt in plaats van de echte content, zijn alle scan-scores onbetrouwbaar: de agent "ziet" immers de blokkade, niet de website.

Door WAF-detectie als eerste stap in de scan uit te voeren, kunnen we:
1. De gebruiker waarschuwen dat scores mogelijk lager uitvallen dan verwacht
2. In de UI een duidelijke banner tonen ("Bot Protection Detected")
3. Toekomstig: scan-strategie aanpassen (bijv. retry met andere headers)

## Impact op AI-zichtbaarheid

### Hoe websites in LLM-antwoorden terechtkomen

Er zijn drie kanalen waarlangs een website in een AI-antwoord kan verschijnen:

| Kanaal | Mechanisme | Voorbeeld |
|--------|-----------|-----------|
| **Training data** | GPTBot/ClaudeBot crawlen content → wordt onderdeel van het model | ChatGPT "weet" iets over een merk zonder te zoeken |
| **Live search (RAG)** | OAI-SearchBot/PerplexityBot zoeken real-time bij een vraag | "Waar kan ik een MacBook kopen?" → live web search |
| **User-initiated browse** | ChatGPT-User/Atlas bezoekt URL op verzoek van gebruiker | "Lees deze pagina voor me" |

### WAF blocking ≠ volledig onzichtbaar

De impact van WAF blocking is **genuanceerder** dan "geblokkeerd = onzichtbaar". Gevestigde merken als Coolblue, MediaMarkt en Bol.com verschijnen gewoon in AI-antwoorden ondanks hun WAF-bescherming. Dit komt door meerdere fallback-kanalen:

**Trainingsdata (grootste factor voor bekende merken):**
LLMs "weten" al over gevestigde retailers. Als je Claude of ChatGPT vraagt "waar kan ik een MacBook kopen?", komt het antwoord uit parametrisch geheugen: niet uit live crawling. De modellen zijn getraind op miljarden webpagina's en kennen bekende merken, hun productaanbod en reputatie. WAF blocking heeft hier nul effect: de kennis zit al in het model.

**ChatGPT Search (Bing-index + product feeds):**
1. **Bing's index als basis**: Bingbot is een verified bot die door vrijwel alle WAFs wordt doorgelaten. ChatGPT haalt basis-informatie (titel, meta description, prijs) uit deze index.
2. **Product feeds**: Merchants kunnen structured product data direct aan OpenAI leveren (via TSV/CSV/XML/JSON feeds). Shopify is ook een third-party search provider.
3. **OAI-SearchBot**: Crawlt aanvullend voor verse, gedetailleerde content. Wordt geblokkeerd door JS challenges.
4. **Third-party data**: Reviews, prijsvergelijkers, Reddit, etc.

### Wanneer WAF blocking wél impact heeft

De impact hangt sterk af van **het type vraag** en **hoe bekend je merk is**:

| Scenario | Impact van WAF blocking |
|----------|------------------------|
| **Bekende merken + algemene vraag** ("waar kan ik een MacBook kopen?") | **Geen**: antwoord komt uit trainingsdata of Bing-index |
| **Bekende merken + specifieke vraag** ("wat is het retourbeleid van Coolblue?") | **Medium**: detail-info vereist live pagina-toegang |
| **Bekende merken + actuele info** ("wat kost een MacBook Pro M4 bij Coolblue?") | **Medium**: Bing-cache kan verouderd zijn |
| **Nieuwe/niche merken + elke vraag** | **Hoog**: geen trainingsdata, geen Bing-autoriteit, afhankelijk van crawling |
| **Toekomstige modelversies** | **Hoog**: GPTBot blokkeren nu → minder kennis in volgende modellen |

### Impact per AI platform

| Platform | Primaire bron | WAF impact |
|----------|--------------|------------|
| **ChatGPT (geen search)** | Trainingsdata | Geen voor bekende merken; hoog voor nieuwe merken in toekomstige modellen |
| **ChatGPT Search** | Bing index + OAI-SearchBot + product feeds | Laag voor shopping, medium-hoog voor informationeel |
| **Google AI Overviews** | Googlebot (verified, passeert WAFs) | Minimaal: Googlebot wordt doorgelaten |
| **Perplexity** | Eigen index (200B+ URLs) + live crawling | Hoog: geen Bing/Google fallback |
| **Claude (geen search)** | Trainingsdata | Geen voor bekende merken; hoog voor nieuwe merken in toekomstige modellen |
| **Gemini** | Google index + live crawling | Laag: Googlebot passeert WAFs |

### Achtergrond: het WAF-landschap in 2025-2026

- Cloudflare blokkeert sinds 1 juli 2025 alle AI crawlers **standaard** op nieuwe domeinen (~20% van het web)
- Volgens OpenAI geldt robots.txt mogelijk niet voor ChatGPT-User, omdat een gebruiker elk verzoek start. ChatGPT-User kan JS challenges nog steeds niet oplossen
- Vercel biedt een "AI Bots Managed Ruleset" waarmee sites specifiek AI crawlers kunnen blokkeren of toelaten
- 60% van ChatGPT-queries wordt beantwoord uit trainingsdata zonder live search; bij productaanbevelingen wordt wél live gezocht

### Impact op scan-scores

Wanneer onze scanner een WAF challenge-pagina ontvangt:

| Scenario | Gevolg voor scan |
|----------|-----------------|
| JavaScript challenge (Cloudflare, AWS WAF, Vercel) | Scanner krijgt lege/minimale HTML → alle content-checks falen |
| CAPTCHA (reCAPTCHA, hCaptcha) | Scanner kan captcha niet oplossen → ziet blokkadepagina |
| Cookie-gebaseerde challenge (PerimeterX, DataDome) | Zonder cookie-jar wordt de request geblokkeerd |
| Rate limiting (429) | Scanner wordt afgekapt |

In alle gevallen scoren de categorieën Discovery, Semantics en Structured Data onterecht laag. De WAF-banner maakt dit transparant voor de gebruiker.

## Provider Detectie-signalen

### Header-gebaseerd (hoogste betrouwbaarheid)

| Provider | Signaal | Extra conditie | Confidence |
|----------|---------|----------------|------------|
| AWS WAF | `x-amzn-waf-action` bevat `challenge` of `captcha` |: | high |
| Cloudflare | `cf-mitigated` bevat `challenge` |: | high |
| Cloudflare (fallback) | `cf-ray` aanwezig | status 403 + body bevat `cf-challenge-running` of `challenges.cloudflare.com` | high |
| DataDome | `x-datadome` aanwezig | status ≠ 200 | high |
| Imperva/Incapsula | `x-iinfo` aanwezig | status in [403, 503] | high |
| Sucuri | `server` bevat `sucuri` of `cloudproxy` | status in [403, 503] | high |
| Akamai | `server` bevat `akamaighost` | status in [403, 503] | high |
| Kasada | `x-kpsdk-ct` aanwezig |: | high |

### Cookie-gebaseerd (via `set-cookie` header)

| Provider | Cookie patroon | Extra conditie | Confidence |
|----------|---------------|----------------|------------|
| PerimeterX/HUMAN | `_px` | status ≠ 200 | medium |
| DataDome | `datadome` | status ≠ 200 | medium |
| Imperva | `incap_ses_` of `reese84` | status ≠ 200 | medium |
| Akamai | `_abck` | status ≠ 200 | medium |

### Body-gebaseerd

| Provider | Body patroon | Extra conditie | Confidence |
|----------|-------------|----------------|------------|
| Vercel | `vercel security checkpoint` | status in [403, 503] | high |
| reCAPTCHA | `recaptcha/enterprise.js` of `recaptcha/api.js` | status in [403, 503] | medium |
| hCaptcha | `hcaptcha.com` of `js.hcaptcha.com` | status in [403, 503] | medium |
| Generiek | `challenge.js`, `captcha`, `verify you are human` | status in [202, 403, 429, 503] + body < 3000 bytes | medium |

> **Note:** Vercel BotID (powered by Kasada) wordt al gedetecteerd via de `x-kpsdk-ct` header. De body-check vangt specifiek Vercel's Attack Challenge Mode en Bot Protection Managed Ruleset op.

## Detectie-strategie

Gelaagde aanpak van specifiek naar generiek:

```
1. Header-checks (hoogste betrouwbaarheid)
   └── Specifieke WAF-headers (x-amzn-waf-action, cf-mitigated, x-datadome, etc.)
   └── Server-header patronen (sucuri, akamaighost)

2. Cookie-checks (midden betrouwbaarheid)
   └── set-cookie patronen (_px, datadome, incap_ses_, _abck)
   └── Altijd gecombineerd met status ≠ 200

3. Body-checks (laagste betrouwbaarheid)
   └── CAPTCHA scripts (reCAPTCHA, hCaptcha)
   └── Generieke challenge-patronen
   └── Altijd gecombineerd met error status + kleine body
```

Eerste match wint: zodra een provider gedetecteerd is, stoppen we.

## Score-betrouwbaarheid

| WAF detected? | Confidence | Interpretatie |
|---------------|------------|---------------|
| Nee |: | Scores zijn betrouwbaar |
| Ja | high | Scores vrijwel zeker beïnvloed door WAF: banner tonen |
| Ja | medium | Scores mogelijk beïnvloed: banner tonen, maar minder zeker |

## Implementatie

### Module

```
lib/isagentready/scanning/scanner.ex   # detect_waf/1 + helpers
```

### Data Model

Het `waf_info` veld op de Scan:

```elixir
# WAF gedetecteerd
%{
  detected: true,
  provider: "Cloudflare",
  type: "JavaScript challenge",
  confidence: "high"
}

# Geen WAF
%{detected: false}
```

### Pseudocode

```elixir
def detect_waf(page) do
  headers = page.headers
  body = page.body || ""
  status = page.status

  case detect_by_headers(headers, status) ||
       detect_by_cookies(headers, status) ||
       detect_by_body(status, body) do
    nil -> %{detected: false}
    match -> Map.put(match, :detected, true)
  end
end

defp detect_by_headers(headers, status) do
  # AWS WAF, Cloudflare, DataDome, Imperva, Sucuri, Akamai, Kasada
  # Retourneert nil of %{provider: ..., type: ..., confidence: ...}
end

defp detect_by_cookies(headers, status) do
  # PerimeterX, DataDome (fallback), Imperva (fallback), Akamai (fallback)
  # Checkt `set-cookie` header op bekende patronen
end

defp detect_by_body(status, body) do
  # reCAPTCHA, hCaptcha, generiek
  # Alleen bij error status codes
end
```

## Test Strategie

```elixir
describe "detect_waf/1" do
  # Header-gebaseerd
  test "detects AWS WAF challenge"
  test "detects AWS WAF captcha"
  test "detects Cloudflare via cf-mitigated"
  test "detects Cloudflare via cf-ray + 403 + challenge body"
  test "detects Cloudflare via challenges.cloudflare.com in body"
  test "detects DataDome via x-datadome header"
  test "detects Imperva via x-iinfo header"
  test "detects Sucuri via server header"
  test "detects Akamai via server header"
  test "detects Kasada via x-kpsdk-ct header"

  # Cookie-gebaseerd
  test "detects PerimeterX via _px cookie"
  test "detects DataDome via datadome cookie"
  test "detects Imperva via incap_ses_ cookie"
  test "detects Akamai via _abck cookie"

  # Body-gebaseerd
  test "detects Vercel Attack Challenge Mode"
  test "detects reCAPTCHA in challenge page"
  test "detects hCaptcha in challenge page"
  test "detects generic challenge"

  # Geen WAF
  test "no WAF on normal 200 page"
  test "no WAF on 403 without challenge indicators"
end
```

## Bronnen

### WAF Providers
- [Cloudflare WAF documentation](https://developers.cloudflare.com/waf/)
- [Cloudflare AI bot blocking (AIndependence)](https://blog.cloudflare.com/declaring-your-aindependence-block-ai-bots-scrapers-and-crawlers-with-a-single-click/)
- [AWS WAF challenge action](https://docs.aws.amazon.com/waf/latest/developerguide/waf-captcha-and-challenge.html)
- [DataDome bot protection](https://docs.datadome.co/)
- [Imperva/Incapsula documentation](https://docs.imperva.com/)
- [Akamai Bot Manager](https://techdocs.akamai.com/bot-manager/docs)
- [PerimeterX/HUMAN](https://docs.humansecurity.com/)
- [Kasada bot detection](https://www.kasada.io/)
- [Vercel BotID](https://vercel.com/docs/botid) (powered by Kasada)
- [Vercel Attack Challenge Mode](https://vercel.com/docs/attack-challenge-mode)
- [Vercel Bot Management](https://vercel.com/docs/bot-management)
- [Sucuri WAF](https://docs.sucuri.net/)

### AI Crawlers & Search
- [OpenAI Crawlers overzicht](https://developers.openai.com/api/docs/bots) (GPTBot, OAI-SearchBot, ChatGPT-User)
- [ChatGPT Search: hoe het Bing's index gebruikt](https://yoast.com/chatgpt-search/)
- [ChatGPT Shopping Research](https://chatgpt.com/features/shopping-research/)
- [OpenAI Product Feed Spec](https://developers.openai.com/commerce/specs/feed/)
- [AI platform citation patterns](https://www.tryprofound.com/blog/ai-platform-citation-patterns)
- [2025 AI Visibility Report: hoe LLMs bronnen kiezen](https://thedigitalbloom.com/learn/2025-ai-citation-llm-visibility-report/)
- [Perplexity stealth crawlers (Cloudflare onderzoek)](https://blog.cloudflare.com/perplexity-is-using-stealth-undeclared-crawlers-to-evade-website-no-crawl-directives/)
