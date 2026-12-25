# Scanner Specification (current methodology 2026-10-30)

> **Historical note:** This document describes the superseded Elixir scanner engine and methodology `2026-10-30`. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Current categorization and checkpoint contract for the IsAgentReady.com scanner engine. The registry and scoring modules are authoritative when this document and older research notes differ.

## Overzicht

IsAgentReady.com scant websites via 5 categorieen met 77 registered readiness checkpoints (plus 5 niet-gescoorde training exposure checks). `Isagentready.Scanning.Scoring.category_checkpoint_counts/0` is de bron van waarheid: Discovery 15, Structured Data 8, Semantics 14, Agent Protocols 28 en Security 12. Niet elk checkpoint is voor iedere site van toepassing. Purpose profiles zijn de primaire interpretatielaag en de algemene headline meet alleen stable-core coverage van toepasselijke signalen.

## Categorieen & Gewichten

| # | Categorie | Gewicht | Beschrijving |
|---|-----------|---------|-------------|
| 1 | AI Content Discovery | 30% | Kunnen AI systemen je content vinden, crawlen en begrijpen? |
| 2 | AI Search Signals | 20% | Bied je machine-leesbare context die AI zoekresultaten verbetert? |
| 3 | Content & Semantics | 20% | Is je content gestructureerd zodat AI agents het kunnen navigeren? |
| 4 | Agent Protocols | 15% | Implementeer je protocollen voor directe AI agent interactie? |
| 5 | Security & Trust | 15% | Voldoe je aan de security baseline die agent protocols vereisen? |

---

## Categorie 1: AI Content Discovery (30%)

Kunnen AI systemen je content vinden, crawlen en begrijpen? Deze categorie checkt de fundamentele signalen die AI crawlers vertellen welke content bestaat, wat is toegestaan, en hoe het efficient geconsumeerd kan worden.

| ID | Checkpoint | Technische Specificatie | Punten | Prioriteit | Maturiteit |
|----|-----------|------------------------|--------|-----------|------------|
| 1.8 | HTTP bot accessibility | Controleert de HTTP-status en botchallenge-signalen in de hoofdpagina. Een 2xx zonder challenge geeft pass; een CAPTCHA- of JavaScript-challenge geeft fail, ook bij HTTP 200. Toegangsweigeringen en andere foutstatussen geven fail. Bij een waargenomen 429 wordt Retry-After gevalideerd als niet-negatieve seconden of geldige HTTP-datum. De probe bewijst geen toegang vanaf alle provider-IP-adressen. | 15 | Critical | Standard |
| 1.1 | robots.txt aanwezig | `GET /robots.txt` retourneert 200 met valide syntax (geen HTML error page). Check `Content-Type` bevat `text/plain`. | 15 | Critical | Standard |
| 1.2 | AI crawler directives | Meet effectieve crawltoegang voor zoekcrawlers, user-initiated fetchers en de standaardpolicy. Training-only agents zoals GPTBot en ClaudeBot worden afzonderlijk gerapporteerd; hun opt-out verlaagt readiness niet. Expliciete toestemming en onbeperkte default-allow geven pass. Gerichte padrestricties of gemengde blokkades geven partial; blokkade van alle readiness-agents geeft fail. Onzekere robots.txt-evidence geeft skip. Dit meet crawltoegang, geen toestemming voor training. | 20 | Critical | Standard |
| 1.3 | XML Sitemap | Leest Sitemap-verwijzingen in robots.txt en probeert daarnaast /sitemap.xml en /sitemap_index.xml. Verifieert de XML en authenticiteit van de opgehaalde sitemap. Een geldige sitemap met robots.txt-verwijzing geeft pass; een geldige sitemap die alleen via een geraden pad is gevonden geeft partial en observed.robots_referenced=false. Een ontbrekende of ongeldige sitemap geeft fail. | 15 | Critical | Standard |
| 1.4 | llms.txt | `GET /llms.txt` retourneert 200 met `text/plain` of `text/markdown` content. Valideer: begint met `#` heading, bevat minstens een URL. Bonus: check voor `/llms-full.txt` companion. Het maximum is 15 punten in de emerging component; dit checkpoint is bonus evidence en wijzigt de headline score niet. **Marktcontext:** adoptie en providergebruik zijn niet vastgesteld als brede norm. Zie [design-decisions.md](design-decisions.md#llmstxt-scoring). | 15 | Important | Emerging |
| 1.7 | Content negotiation (text/markdown) | Accepteert een geadverteerde same-origin Markdown-mirror via HTML of HTTP Link met rel=alternate en type=text/markdown. De mirror moet authentieke, bruikbare Markdown teruggeven zonder botchallenge; dit geeft pass zonder Vary: Accept te vereisen. Anders volgt een GET van de gescande URL met Accept: text/markdown. Bij negotiation zijn content-type, Vary: Accept en inhoudskwaliteit bepalend voor pass of partial. HTML of een fout geeft fail. Geen van beide routes bewijst volledige semantische gelijkheid met de HTML. | 15 | Important | Emerging |
| 1.5 | Meta robots / X-Robots-Tag | Parse `<meta name="robots">` en `X-Robots-Tag` HTTP header. Check voor `noindex`, `nofollow`, `nosnippet`, `noai`, `noimageai`. Score: geen restrictieve directives = vol; sommige restricties = partial; `noindex` = 0. | 15 | Important | Standard |
| ~~1.6~~ | ~~Canonical URL~~ | ~~VERWIJDERD - pure SEO signal dat niet specifiek bijdraagt aan AI agent discovery. Canonical URLs helpen zoekmachines bij deduplicatie maar geen enkel AI-systeem faalt door een missende canonical.~~ | ~~10~~ | | |
| 1.6 | Content freshness signals | Check voor `dateModified` in JSON-LD, `article:modified_time` meta tag, `datePublished` in JSON-LD, `article:published_time` meta tag, `<time datetime>` elementen, en `Last-Modified` HTTP header. Score: `dateModified` aanwezig = 10pt (vol); alleen `datePublished` = 7pt (partial); alleen `Last-Modified` header = 5pt (partial); geen signalen = 0pt. **Onderzoeksbasis:** ChatGPT toont 3.2× voorkeur voor sites met verse content signalen (blog research). | 10 | Important | Standard |
| 1.9 | Link response headers | Meet algemene ontdekkingslinks uit bezochte HTML-content, metadata en HTTP Link-headers. Resolvet relatieve URLs tegen de bezochte pagina, begrenst same-origin probes en verifieert bruikbare discovery-resources. observed.discovery_links bevat onafhankelijk de geadverteerde, onderzochte en geverifieerde URLs en het resultaat voor AR-READ-06. Zonder API-surface geeft een geverifieerde contentlink pass en ontbrekend bewijs fail. Bij een API-surface wordt daarnaast API-specifieke Link-discovery beoordeeld. Een succesvolle guessed-path fetch bewijst geen ontdekking vanuit content. | 10 | Important | Standard |
| 1.10 | Content Signals | Parse robots.txt voor `Content-Signal:` directives met de sleutels `ai-train`, `search`, of `ai-input`. Pass (10pt): minstens een directive met een herkende sleutel. Partial (5pt): directive aanwezig zonder herkende sleutels. Fail (0pt): geen directive. Skip (max_score 0) als geen robots.txt. **Onderzoeksbasis:** IETF draft `draft-romm-aipref-contentsignals` plus contentsignals.org. Cloudflare's isitagentready.com vereist dit voor Level 2. | 10 | Important | Emerging |
| 1.11 | AGENTS.md agent guide | `GET /AGENTS.md` retourneert 200 met `text/plain`/`text/markdown`/`text/html`, begint met een `#` heading en bevat substantiele inhoud (>=50 tekens). Pass (10pt): valide guide aanwezig. Fail (0pt): ontbreekt of HTML soft-404. **Marktcontext:** opkomende conventie (agents.md); agents proberen `/AGENTS.md` actief tijdens hun discovery-sequence, naast llms.txt en de `/.well-known` manifests (waargenomen in echte crawl-logs). | 10 | Important | Emerging |
| 1.12 | Agent content contracts | Conditional op auth/pricing/app signalen in HTML. Probe `/auth.md` en `/pricing.md`. Pass (10pt): alle vereiste markdown-contracten aanwezig, 200 status, text/plain of text/markdown, `#` heading, >=80 tekens. Partial: een deel aanwezig. Fail: signalen aanwezig maar contracten ontbreken. Skip (max_score 0) als geen auth/pricing/app signalen. | 10 | Important | Emerging |
| 1.13 | Soft-404 hygiene | Probeert een gerandomiseerd ontbrekend pad. HTTP 404 of 410 geeft pass. Een redirect naar een echte, same-origin gelinkte pagina kan ook pass geven wanneer een directe fetch dezelfde authentieke inhoud toont en een onafhankelijke controle wel 404 of 410 geeft. Een catch-all redirect, homepage-shell of 2xx-foutpagina geeft fail. Onzekere foutstatussen of een cross-origin redirect geven partial; een onuitvoerbare probe geeft skip. Waargenomen 429-antwoorden bewaren Retry-After-evidence. | 10 | Important | Standard |
| 1.14 | DNS-AID agent records | DoH-lookups (dns.google JSON) van `_index._agents.{domein}` (SVCB en TXT), `_mcp._agents.{domein}` en `_a2a._agents.{domein}` (SVCB). Pass (10pt): minstens een SVCB/HTTPS-antwoord in de resolverrespons, ook als dat van een CNAME-doel komt. Partial (5pt): alleen TXT-fallback. Directe SVCB en TXT kunnen samen bestaan. De checker doet geen extra lookup voor een CNAME-doel en valideert geen SVCB-parameters of endpoint. Fail (0pt): geen records. Skip als de fetcher geen JSON kan ophalen. Emerging bonus, telt nooit mee in de headline-denominator. Spec: draft-mozleywilliams-dawn-dnsaid; Cloudflare's isitagentready.com checkt dezelfde namen. | 10 | Nice-to-have | Emerging |
| 1.15 | First-party pricing page | Zoekt op de homepage een same-origin prijslink (pad `/pricing`, `/plans`, `/prices`, `/prijzen` of `/tarieven`, of linktekst zoals "Pricing"). Zonder link: een GET naar `/pricing`. Pass (10pt): HTTP 200 op dezelfde origin, niet de homepage, met prijzen in de server-HTML. `Offer`-schema is optioneel en staat in `observed.offer_schema`. Partial (5pt): de gelinkte pagina antwoordt, maar de server-HTML toont geen prijzen. Een pagina met dezelfde zichtbare tekst als de homepage (een soft-404-shell) telt geen prijzen: een probe slaat dan over, een link geeft partial (`observed.same_as_home`). Fail (0pt): de gelinkte pagina antwoordt niet of verwijst naar de homepage. Skip (max_score 0) zonder prijslink en zonder prijzen op `/pricing`. Eén GET via `fetch_page_same_origin`. AR-READ-11. | 10 | Nice-to-have | Emerging |

---

## Categorie 2: AI Search Signals (20%)

Biedt de site machine-leesbare metadata die AI-zoekproducten (ChatGPT, Perplexity, AI Overviews) helpt de content te begrijpen en citeren? Deze signalen werken indirect - via zoekmachine-indexering - niet door directe parsing door LLM crawlers.

> **Belangrijk:** We analyseren de initiële HTML-response zonder JavaScript uit te voeren. Dit meet beschikbaarheid voor crawlers die alleen ophalen en voor niet-gerenderde retrieval. Het simuleert niet iedere browseragent. JSON-LD die alleen na JavaScript verschijnt, is niet beschikbaar in deze fetchbare HTML-laag en scoort daarom 0 punten. Zie [design-decisions.md](design-decisions.md#25-fetchbare-html-als-bewust-scanperspectief) voor de volledige rationale.
>
> **Nuance:** Gebruik van structured data verschilt per zoek- en retrievalpipeline. Google kan JavaScript-gegenereerde JSON-LD na rendering verwerken, maar niet alle bots voeren JavaScript uit. De score meet daarom JSON-LD in de initiële HTML als betrouwbare basis. Zie [Google Search Central](https://developers.google.com/search/docs/appearance/structured-data/generate-structured-data-with-javascript).

| ID | Checkpoint | Technische Specificatie | Punten | Prioriteit | Maturiteit |
|----|-----------|------------------------|--------|-----------|------------|
| 2.1 | JSON-LD aanwezig | Parse alle `<script type="application/ld+json">` tags. Minstens een valide JSON-LD block met `@context` van `https://schema.org` (of `http://schema.org`). Valideer JSON parsing. | 20 | Critical | Standard |
| 2.2 | Organization / WebSite schema | JSON-LD bevat `@type: "Organization"` of `@type: "WebSite"` met minimaal: `name`, `url`. Bonus: `logo`, `sameAs` (social profiles), `contactPoint`. | 15 | Critical | Standard |
| 2.3 | High-value schema types | Check voor 17 types die correleren met hogere zichtbaarheid in AI-zoekresultaten. **Content:** `Article`, `NewsArticle`, `BlogPosting`. **Commerce/SaaS:** `Product`, `SoftwareApplication`, `WebApplication`, `MobileApplication`. **Business:** `LocalBusiness`, `Service`. **Interactive:** `FAQPage`, `QAPage`, `HowTo`, `Course`, `JobPosting`. **Media:** `VideoObject`, `Event`, `Recipe`. Score op basis van aanwezigheid van minstens een high-value type met required properties gevuld. | 20 | Important | Standard |
| 2.4 | Entity linking (@id) | JSON-LD entities gebruiken `@id` voor cross-referencing. Check dat minstens een entity een `@id` property heeft. Bonus: entities refereren naar elkaar via `@id`. | 10 | Important | Standard |
| ~~2.6~~ | ~~Open Graph / Twitter Cards~~ | ~~VERWIJDERD - Open Graph en Twitter Card tags zijn social media preview metadata, niet AI agent readiness signalen. Geen enkele gezaghebbende GEO/LLM-SEO bron (Vercel, Go Fish Digital, Search Engine Land) noemt OG tags als factor voor AI agent discoverability.~~ | ~~15~~ | | |
| 2.6 | Schema validatie | JSON-LD blocks passeren structurele validatie: geen duplicate `@type` in zelfde block, required properties aanwezig voor gedeclareerd type, geen lege/null required velden. Punten aftrek voor malformed schemas. | 10 | Nice-to-have | Standard |
| 2.7 | FAQPage schema | Alleen toepasselijk wanneer de pagina zichtbare FAQ-content of `FAQPage` JSON-LD bevat. Pass (10pt): valide `Question`/`acceptedAnswer` paren die ook zichtbaar op de pagina staan. Partial (5pt): schema aanwezig zonder valide paren. Fail (0pt): zichtbare FAQ zonder `FAQPage` schema, of schema dat niet overeenkomt met de zichtbare vragen en antwoorden. De vergelijking negeert witruimte en HTML-tags: een antwoord mag over meerdere `<p>`-elementen staan, en HTML of entities in de schema-tekst tellen als hun tekstinhoud. Inhoud met `hidden` of `aria-hidden="true"` telt niet als zichtbaar. Binnen een zichtbare FAQ-regio telt een ingeklapt antwoordpaneel met `inert` of `hidden="until-found"` wel. Een `inert`-vraag, of een `inert`-element met een vraag erin, telt niet. Skip (max_score 0): geen zichtbare FAQ en geen FAQPage. Schema.org maakt vragen en antwoorden machineleesbaar, maar algemene Google FAQ-rich-result eligibility wordt niet geclaimd. | 10 | Important | Standard |
| 2.8 | Author attribution | Check voor auteur-signalen in hierarchie: (1) JSON-LD `author` met `@type: Person/Organization` en `name` = 10pt, (2) `<meta name="author">` = 7pt, (3) `<link rel="author">` of `<a rel="author">` = 5pt, (4) geen = 0pt. **Onderzoeksbasis:** 96% van Google AI Overview bronnen tonen E-E-A-T signalen; Claude en ChatGPT prefereren content met duidelijke auteur-attributie. | 10 | Important | Standard |
| 2.9 | Trust anchor pages | Ontdekt about-, contact- en privacypagina's via same-origin links op de homepage (gelokaliseerde paden zoals `/over-ons` en `/privacyverklaring` inbegrepen), valt terug op `/about`, `/contact`, `/privacy`. Haalt elke pagina parallel same-origin op en vereist 2xx plus >=500 tekens zichtbare tekst. Pass (10pt): alle drie. Partial (7pt): twee, (3pt): een. Fail (0pt): geen. Skip (max_score 0) zonder fetcher. **Onderzoeksbasis:** E-E-A-T; is-agentic.com verifieert dezelfde drie pagina's voordat een agent een bedrijf aanbeveelt. | 10 | Important | Standard |

---

## Categorie 3: Content & Semantics (20%)

Is de content gestructureerd op een manier die AI agents kunnen navigeren en begrijpen? Browseragents kunnen de gerenderde DOM, accessibility tree en screenshots combineren. Goede semantic HTML en heading hierarchy leveren betrouwbare signalen in al deze representaties.

| ID | Checkpoint | Technische Specificatie | Punten | Prioriteit | Maturiteit |
|----|-----------|------------------------|--------|-----------|------------|
| 3.1 | Server-side rendered content | Vergelijk content zichtbaar in raw HTML response vs wat JS execution vereist. Check: bevat `<body>` betekenisvolle tekst (>200 characters zichtbare tekst exclusief scripts/styles), of is het een lege shell met JS bundle references? Check ook voor `<noscript>` fallback content. | 20 | Critical | Standard |
| 3.2 | Heading hierarchy | Parse alle `<h1>` t/m `<h6>` tags. Check: precies een `<h1>`, headings slaan geen levels over (geen `<h1>` -> `<h3>` zonder `<h2>`), headings bevatten betekenisvolle tekst. Correcte hierarchy = 40% meer kans op citatie. | 20 | Critical | Standard |
| 3.3 | Semantic HTML elementen | Check voor aanwezigheid van semantic landmark elementen: `<header>`, `<nav>`, `<main>`, `<article>` of `<section>`, `<footer>`. Score: 4pt per aanwezig element (max 5 elementen = 20pt). | 20 | Important | Standard |
| 3.4 | ARIA landmarks | Check voor ARIA roles of landmarks: `role="navigation"`, `role="main"`, `role="banner"`, `role="contentinfo"`, `aria-label` op interactieve elementen, `aria-describedby`. Score op basis van aanwezigheid van minstens 3 distincte ARIA attributen/roles. | 10 | Important | Standard |
| 3.5 | Image alt text | Alle `<img>` tags hebben niet-lege `alt` attributen. Score: (images met alt / totaal images) * 15. Nul images = volle punten. Decoratieve images met `alt=""` zijn acceptabel. | 15 | Important | Standard |
| 3.6 | Language attribuut | `<html>` tag heeft `lang` attribuut met valide BCP 47 taalcode (bijv. `en`, `nl`, `en-US`). | 5 | Nice-to-have | Standard |
| 3.7 | Descriptieve link teksten | Sample `<a>` tags. Flag links met generieke tekst: "click here", "read more", "learn more", "here", "link" (case-insensitive). Score: (descriptieve links / totaal links sampled) * 10. Sample max 50 links. | 10 | Nice-to-have | Standard |
| 3.9 | Form label coverage | Parse alle `<input>`, `<select>`, `<textarea>` (exclusief hidden/submit/button/reset/image). Check of elk veld een label-associatie heeft: `<label for="id">`, wrapping `<label>`, `aria-label`, `aria-labelledby`, `title`, of `placeholder`. Score: (gelabelde inputs / totaal inputs) × 10. Skip als geen form inputs. **Onderzoeksbasis:** compatibele browseragents kunnen formuliervelden via accessibility snapshots identificeren. Zonder label-associaties missen snapshot-afhankelijke browseragents de verwachte veldnaam; algemene browseragents kunnen ook DOM- en screenshotcontext gebruiken. | 10 | Important | Standard |
| 3.10 | Form field autocomplete | Parse `<input>` tags met applicable types (text, email, tel, url, password, search, name, of geen type). Check voor `autocomplete` attribuut. Score: ratio-based × 10. Pass bij ≥80%, partial bij ≥40%, fail daaronder. Skip als geen applicable inputs. **Onderzoeksbasis:** WCAG 2.1 SC 1.3.5 "Identify Input Purpose" - autocomplete hints helpen AI agents en browsers om formulieren correct in te vullen. | 10 | Important | Standard |
| 3.11 | Keyboard navigability | Check voor keyboard accessibility anti-patterns: positieve `tabindex` waarden (breken natuurlijke focusvolgorde), divs met `onclick` zonder `tabindex`/`role` (onbereikbaar voor keyboard/agents), en interactieve elementen (div/span met event handlers) zonder ARIA role. Pass (5pt): geen issues. Partial (3pt): ≤2 issues. Fail (1pt): >2 issues. Skip als geen interactieve elementen. **Onderzoeksbasis:** AI agents zoals Playwright MCP gebruiken keyboard-navigatie via de accessibility tree. | 5 | Important | Standard |
| 3.12 | Document title | Parse `<title>` element. Check aanwezigheid, niet-leeg, niet generiek ("Home", "Untitled", etc.), en lengte 10-70 chars. Pass (10pt): beschrijvende titel 10-70 chars. Partial (7pt): >70 chars (truncatie-risico). Partial (5pt): <10 chars. Partial (3pt): generieke titel. Fail (0pt): leeg of ontbrekend. **Onderzoeksbasis:** AI agents gebruiken `<title>` als primaire label bij citeren en indexeren. Lighthouse weight 7. | 10 | Important | Standard |
| 3.13 | Button accessible names | Parse `<button>`, `<input type="submit/button/reset/image">`, en `[role="button"]` elementen. Check of elk een toegankelijke naam heeft via tekst content, `aria-label`, `aria-labelledby`, `title`, of `value`. Score: ratio-based × 5. Skip als geen buttons. **Onderzoeksbasis:** snapshot-afhankelijke browseragents kunnen buttons via hun toegankelijke naam identificeren. Zonder naam ontbreekt een betrouwbare semantische interactiereferentie. Lighthouse weight 10. | 5 | Important | Standard |
| 3.14 | aria-hidden misuse | Check voor `aria-hidden="true"` misbruik: (1) op `<body>` element → fail (0pt, verbergt hele pagina), (2) op container met focusbare elementen (links, buttons, inputs) → partial (3pt); elementen in een `inert`-container of onder een `inert`-voorouder tellen niet mee, want die kunnen geen focus krijgen, (3) correct gebruik of afwezig → pass (10pt). **Onderzoeksbasis:** `aria-hidden="true"` op focusbare elementen corrumpeert de accessibility tree die compatibele browseragents voor semantische interactie kunnen gebruiken. Lighthouse weight 10. | 10 | Important | Standard |
| 3.15 | Dynamic widget state | Conditional op dynamic widgets of live regions in server HTML. Detecteert ARIA widget roles, `<details>`, `<dialog>`, `aria-expanded`, `aria-selected`, `aria-checked`, `aria-current`, `aria-pressed`, `aria-controls`, `aria-live`, en `role="status"/"alert"`. Een element met `aria-expanded` zonder widget role telt als widget (het WAI-ARIA disclosure pattern). Pass (10pt): widgets hebben state en live updates zijn aangekondigd; een pagina zonder widgets met een live region haalt ook 10pt, want er ontbreekt geen state. Partial: enkele states aanwezig. Fail: widgets zonder state. Skip (max_score 0) als geen dynamic widgets/live regions. | 10 | Important | Standard |

---

## Categorie 4: Agent Protocols (15%)

Deze categorie meet machineleesbare protocolsignalen voor directe interactie, waaronder A2A Agent Cards, MCP discovery en OpenAPI. WebMCP-uitkomsten blijven afzonderlijk experimenteel bewijs en tellen niet mee in de stable-coreheadline of doelprofielen.

| ID | Checkpoint | Technische Specificatie | Punten | Prioriteit | Maturiteit |
|----|-----------|------------------------|--------|-----------|------------|
| 4.1 | WebMCP Declarative API | Current conformance: (1) `<form>`, `<input>`, `<select>` of `<textarea>` elementen met Chrome-gedocumenteerde `toolname` en `tooldescription` attributen, plus optioneel `toolparamdescription` op inputs; of (2) de imperative API `document.modelContext.registerTool()` of `window.toolManager.registerTool()` (met `naturalLanguageProperties` voor de verplichte velden `description`, `inputSchema` en `outputSchema`, plus optionele `annotations` en `exposedToOrigins` in de opties), inclusief optional chaining (`document.modelContext?.registerTool`, `window?.toolManager?.registerTool`) en feature-detected registratie zoals Shopify's storefront-adapter (`cdn.shopify.com/storefront/webmcp/`) en OpenAI's docs-bundle (`modelContext` via fallback-expressie, daarna `registerTool`); same-origin scripts met `webmcp`/`modelcontext`/`toolmanager` in de URL worden vóór het bundle-budget van 5 opgehaald. Legacy `navigator.modelContext` zonder document- of toolManager-fallback, `provideContext`, `toolcall` en uitsluitend gehypheneerde annotaties worden als partial/informatief gemarkeerd en krijgen geen pass; een page-level `<script id="webmcp">`-manifest telt sinds 2026-08-27 niet meer als signaal. Specs: https://webmachinelearning.github.io/webmcp/ en https://developer.chrome.com/blog/webmcp-epp | 25 | Important | Experimental |
| 4.3 | A2A Agent Card | Probe in volgorde: `/.well-known/agent-card.json`, dan `/.well-known/agent.json`. A2A 1.0 pass vereist niet-lege `name`, `description`, `version`, `capabilities`, en minstens een complete `supportedInterfaces` entry met een absolute productie-HTTPS `url`, ondersteunde `protocolBinding` (`JSONRPC`, `GRPC`, of `HTTP+JSON`) en niet-lege `protocolVersion`. De verwijderde A2A 0.3 top-level velden `url`, `protocolVersion` en `preferredTransport` zijn niet vereist. Legacy 0.3 cards krijgen partial en worden als legacy gemarkeerd. IsAgentReady serveert Send Message en Get Task op `/a2a/v1`. Anonieme List Tasks en Cancel Task operaties zijn bewust niet ondersteund, omdat de publieke interface geen taakgebonden autorisatiecapaciteit uitgeeft. De card declareert streaming, push notifications en extended Agent Cards als niet ondersteund; hun routes geven de voorgeschreven gestructureerde A2A-fout terug. Spec: https://a2a-protocol.org/latest/specification/ | 25 | Important | Emerging |
| 4.4 | MCP Discovery (Server Card) | Probe in volgorde: `/.well-known/mcp.json`, `/.well-known/mcp/server-card.json`, `/.well-known/mcp/server-cards.json`. Pass (10pt) volledig: top-level `serverInfo.name` of `name` (SEP-1649). Pass (10pt) legacy: alleen `mcpServers` map aanwezig (oude Anthropic mcp.json formaat). Partial (5pt): JSON maar geen herkende velden. Fail (0pt): niets. Spec: modelcontextprotocol PR 2127 (SEP-1649). | 10 | Nice-to-have | Emerging |
| 4.5 | OpenAPI / API documentatie | Check voor `/openapi.json`, `/openapi.yaml`, `/swagger.json`, `/api-docs`, `/.well-known/openapi`. Valide OpenAPI 3.x spec = volle punten. Swagger 2.x = partial (15pt). | 20 | Important | Standard |
| 4.6 | agents.json | `GET /.well-known/agents.json` of `/agents.json`. Wildcard AI spec voor stateless API contracts. Valide JSON met agent endpoint definities. | 10 | Nice-to-have | Experimental |
| 4.7 | Declarative Form Quality | Valideert uitsluitend forms met exact de current declarative attributen `toolname` en `tooldescription`. Current imperative WebMCP activeert deze conditional niet; legacy gehypheneerde forms worden niet meegerekend. Zonder current declarative form is de status `:skip` met `max_score: 0`. Sub-checks: `toolname` volgt snake_case (5pt), `tooldescription` >= 10 chars (5pt), alle form fields hebben `name` attribute (3pt), form fields hebben associated `<label>` (3pt), `toolparamdescription` aanwezig op inputs (4pt). | 20 | Important | Experimental |
| 4.9 | Interactive Surface Coverage | Analyseert zichtbare en bedienbare HTML-surfaces en berekent hoeveel daarvan gedekt zijn door WebMCP-toolannotaties. Subtrees onder native `hidden` of `inert` en nooit-gerenderde `template`, `script`, `style` of `noscript` content tellen niet mee. Sub-checks: form coverage ratio (6pt), search inputs gedekt (4pt), action buttons gedekt (4pt), filter controls gedekt (3pt), tool-to-surface ratio >= 50% (3pt). `:skip` als geen surfaces. | 20 | Important | Experimental |
| 4.10 | API Catalog (RFC 9727) | `GET /.well-known/api-catalog` met `Accept: application/linkset+json`. Pass (10pt): JSON met `linkset` array waar elke entry minstens `anchor` URL plus een van `service-desc`/`service-doc`/`status` link-relations heeft. Partial (5pt): JSON aanwezig maar geen linkset shape. Fail (0pt): niets. Spec: RFC 9727 + RFC 9264. | 10 | Important | Emerging |
| 4.11 | Agent Skills index | Probe in volgorde: `/.well-known/agent-skills/index.json`, `/.well-known/skills/index.json`. Pass (10pt): JSON met een v0.2.0-`$schema` (`https://schemas.agentskills.io/discovery/0.2.0/schema.json`) en een `skills` array waar elke entry `name`, `type` (`skill-md` of `archive`), `description`, `url` en `digest` (`sha256:` plus 64 hex) heeft. Partial (5pt): array aanwezig maar entries missen velden. Fail (0pt): niets. Spec: cloudflare/agent-skills-discovery-rfc v0.2.0. | 10 | Nice-to-have | Emerging |
| 4.12 | x402 Payment Protocol | Conditional op commerce: minstens twee verschillende storefront-signalen (JSON-LD `Offer`, `Product`, `AggregateOffer` of `PaymentChargeSpecification`, een cart- of checkout-form of -link, `data-shopify`). Probe `/api`, `/api/v1`, `/` voor HTTP 402 response. Pass (5pt): minstens een 402 met een geldige x402 v2-challenge in de `PAYMENT-REQUIRED`-header (Base64 JSON met `x402Version` 2, een `resource.url` en een niet-lege `accepts` lijst waarin elke offer volledig is). Een kale 402 geeft `x402_challenge_missing`. Fail (0pt): niets. Skip (max_score 0) als geen commerce. Spec: x402 Foundation (eerder Coinbase) / Cloudflare. | 5 | Nice-to-have | Experimental |
| 4.13 | MPP (Machine Payments Protocol) | Conditional op commerce. `GET /openapi.json` en check voor `x-payment-info` extension op operations. Pass (5pt): minstens een. Fail (0pt): niets. Skip (max_score 0) als geen commerce. | 5 | Nice-to-have | Experimental |
| 4.14 | UCP (Universal Commerce Protocol) | Conditional op commerce. `GET /.well-known/ucp`. Pass (5pt): JSON met een top-level `version` string en een niet-lege `capabilities` lijst. Beperking: het huidige UCP-profiel zet `version` en een `capabilities` map onder `ucp`; deze check leest die vorm niet. Fail (0pt): niets. Skip (max_score 0) als geen commerce. | 5 | Nice-to-have | Experimental |
| 4.15 | ACP (Agentic Commerce Protocol) | Conditional op commerce. `GET /.well-known/acp.json`. Pass (5pt): JSON met een niet-lege `flows` lijst en een `capabilities` object. Beperking: het huidige ACP-discoverydocument (spec 2026-04-17) heeft geen top-level `flows`; deze check leest die vorm niet. Fail (0pt): niets. Skip (max_score 0) als geen commerce. Spec: Stripe + OpenAI ACP. | 5 | Nice-to-have | Experimental |
| 4.16 | AP2 (Agent Payments Protocol) | Conditional op commerce. Methodologie 2027-01: inspecteer A2A Agent Card uit 4.3 op de AP2-extensie in `capabilities.extensions` (`https://github.com/google-agentic-commerce/ap2/v1`). `capabilities.payments`, `capabilities.ap2` en de oude `extensions`-entry tellen ook (niet-canoniek). Methodologie 2026-10-30 en ouder: alleen de top-level `extensions`-entry met `https://google.github.io/A2A/extensions/ap2`, of `capabilities.payments` of `capabilities.ap2`. Pass (5pt): AP2 gedeclareerd. Fail (0pt): niets. Skip (max_score 0) als geen commerce. Spec: Google AP2. | 5 | Nice-to-have | Experimental |
| 4.17 | OpenAPI actionability quality | Conditional op valide OpenAPI/Swagger JSON. Checkt of operations `operationId`, summary/description, typed parameters/request bodies, 2xx response schemas of beschreven 204-responses, 4xx/5xx/default error models, en beschreven reusable schemas hebben. Lokale `#/components/*`-referenties, herbruikbare Path Item-objecten en overgeerfde path-parameters worden begrensd en cycle-safe geresolved. Pass bij sterke dekking (>=13/15), partial bij deeldekking, fail bij geen callable operations. Skip (max_score 0) als geen OpenAPI JSON. | 15 | Important | Standard |
| 4.18 | MCP server card quality | Conditional op MCP discovery document. Checkt server identity/version, transport type + endpoint, declared capabilities, auth metadata, en description/instructions. Pass bij sterke dekking (>=13/15), partial bij deeldekking, fail bij zwakke card. Skip (max_score 0) als geen MCP discovery. | 15 | Important | Emerging |
| 4.19 | Live OpenAPI verification | Selecteert maximaal één same-origin GET zonder authenticatie, path parameters, verplichte inputs of request body. Verstuurd geen credentials en controleert een gedocumenteerde 2xx-status en media type. Skip als geen veilige operatie aantoonbaar is. | 10 | Important | Supported |
| 4.20 | Live MCP verification | Verifieert uitsluitend same-origin Streamable HTTP. Ontdekt de endpoint via een optionele MCP Server Card of de /mcp-fallback. Probeert MCP 2026-07-28 via stateless server/discover; een exact ID-gematcht method-not-found-antwoord via HTTP 200 of 404 kan de legacy initialize/initialized-handshake starten. Ondersteunt JSON en begrensde, complete SSE-antwoorden met protocolvalidatie. HTTP 401/403 blijft ongeverifieerd partial. Leest geadverteerde tools/resources en controleert een ongeldige methode, zonder tools aan te roepen of credentials te sturen. Protocolvaliditeit en aantallen tools/resources worden afzonderlijk geregistreerd; een lege lijst bewijst geen taakinterface. | 10 | Important | Supported |
| 4.21 | AI Catalog | Ontdekt een same-origin AI Catalog via HTML-head of HTTP Link en valt terug op /.well-known/ai-catalog.json. Relatieve advertenties resolven tegen de gescande pagina. Valideert media type, specVersion, begrensde entries en precies één URL of inline data per entry. Pass vereist dat zowel de homepage-head als een equivalente HTTP Link-header dezelfde geldige catalogus adverteren. Een geldige catalogus zonder beide advertenties geeft partial. Emerging bonusbewijs, nooit onderdeel van de headline-denominator. | 10 | Nice-to-have | Emerging |
| 4.22 | API error responses | Conditional op een gevonden OpenAPI-document. Bepaalt de API-basis uit `servers[0].url` (moet same-origin zijn) plus het langste gemeenschappelijke padprefix van `paths` en doet een GET naar `{basis}/isagentready-missing-{token}` met `Accept: application/json`. Pass (10pt): 404/410 met JSON-body (`application/json` of `application/problem+json`) die `title`, `detail`, `error`, `message`, `code`, `type` of `status` bevat. Partial (5pt): andere 4xx met JSON of JSON zonder foutvelden. Fail (0pt): HTML, 2xx (soft 404 in de API) of cross-origin redirect. Skip (max_score 0) zonder OpenAPI, bij een cross-origin server of als de fetcher geen JSON-metadata ondersteunt. | 10 | Important | Supported |
| 4.23 | API rate-limit headers | Inspecteert de responseheaders en statussen van de live probes 4.19 en 4.22. Geldige standaard RateLimit-velden geven pass; gemengde geldige en ongeldige velden of alleen geldige legacyvelden geven partial. Ongeldige waarden geven fail. Elke waargenomen HTTP 429 vereist een geldige Retry-After, ook wanneer andere quotaheaders geldig zijn. Ontbrekende optionele headers of ontbrekende responses geven skip. Er worden geen extra requests gedaan om throttling uit te lokken. | 5 | Nice-to-have | Emerging |
| 4.24 | Developer docs discoverability | Conditional op een gedetecteerd API-surface (OpenAPI, MCP of A2A). Pass (5pt): een geslaagde homepage-representatie linkt same-origin naar `/docs`, `/developers`, `/api`, `/api-docs`, `/documentation` of `/reference` (met optioneel localeprefix), of linkt naar een docshost van dezelfde site (`docs.`, `developer.`, `developers.` of `documentation.`), of adverteert via een geldige `Link`-header een same-context `service-doc` in `text/html`. Fail (0pt): geen link. Skip (max_score 0) zonder API-surface, zodat contentsites niet worden gestraft. | 5 | Nice-to-have | Emerging |
| 4.25 | MCP Apps UI resources | Conditional op een geslaagde 4.20. Gebruikt de sessie van 4.20: een tool met `_meta.ui.resourceUri` (een `ui://`-URI) of een `ui://`-resource uit `resources/list`. Stuurt maximaal één read-only JSON-RPC `resources/read` (een POST) in de geverifieerde sessie van 4.20. Dit is de enige POST van de coverage-checks. De read start pas als 4.20 een resultaat heeft en heeft een eigen budget van maximaal 4 s. Een trage read raakt dus alleen 4.25. Roept nooit een tool aan. Pass (10pt): de resource heeft mimeType `text/html;profile=mcp-app` en inhoud. Partial (5pt): de resource leest niet als MCP App of de read faalt. Fail (0pt): geen UI-resource. Skip (max_score 0) zonder geverifieerde MCP-sessie. AR-ACT-05. | 10 | Nice-to-have | Emerging |
| 4.26 | NLWeb ask endpoint | Doet één same-origin GET naar /ask met een vaste vraag en streaming=false. Pass vereist schema.org-resultaten in JSON of een begrensd SSE-antwoord én een ask-tool in de geverifieerde MCP-sessie van 4.20. Alleen /ask, alleen MCP ask of JSON zonder schema.org-resultaten geeft partial; geen van beide geeft fail. observed.streaming noteert het formaat. De MCP-tool wordt niet uitgevoerd, equivalente antwoorden en taakuitvoering blijven onbekend. Informatief, zonder punten. AR-ACT-09. | 0 | Nice-to-have | Experimental |
| 4.27 | Agent checkout | Alleen op een commerce-surface van `SurfaceClassifier`, dezelfde surfaces als de scoring. De classifier gebruikt ook de storefront-heuristiek `Commerce.site?/1`, die 4.12 tot en met 4.16 start. Een commercecheck die draait, telt dus ook mee. GET van `/.well-known/acp.json` (4.15) en van één same-origin checkoutpagina uit de homepage-links. Pass (5pt): Stripe Link-markers, Shared Payment Token-markers of een `checkout_sessions`-endpoint in het ACP-manifest. Fail (0pt): geen signaal. Skip (max_score 0) zonder commerce. Stuurt nooit een POST. AR-ACT-08. | 5 | Nice-to-have | Experimental |
| 4.28 | SDKs and CLI | Leest homepage, same-site docspagina's, llms.txt en AI Catalog. SDK- en CLI-signalen worden afzonderlijk geclassificeerd. Pass vereist een als SDK benoemde registry-link én aparte CLI-publicatie- of installatie-instructies. Een generiek npm- of pip-installatiecommando bewijst geen SDK en kan niet dubbel tellen als CLI en SDK. Alleen één interface, een onduidelijk publicatiesignaal of een gelinkte vermelding geeft partial; geen signaal geeft fail. CLI-signalen voeden 4.29. Er worden geen packages geïnstalleerd of uitgevoerd. AR-ACT-06. | 5 | Nice-to-have | Emerging |
| 4.29 | Agent task access | Afgeleid zonder requests, op basis van de definitieve api-, mcp-, commerce- en auth-surfaces. Pass vereist een protocolgeldige MCP-sessie die niet-lege tools met mogelijke acties vermeldt. Alleen resources, read-only tools of CLI-documentatie blijven partial. Een lege of ontbrekende interface op een gedetecteerde taaksurface geeft fail. Zonder gedetecteerde taaksurface blijft de scope onbekend: partial met max_score 0. Tools worden niet aangeroepen en CLI's niet uitgevoerd; task_success blijft unknown. De MUST-strength van AR-ACT-10 en de bonus-scorerol blijven afzonderlijk zichtbaar. | 5 | Nice-to-have | Emerging |
| 4.30 | Docs pages that answer | Meet ontdekte documentatie onafhankelijk van API-detectie en de status van 4.24, ook op informatieve websites. Haalt de docslink en maximaal twee gelinkte docspagina's op dezelfde host op via same-site GETs. Machinecontracten zijn geen docspagina's. Leesbare pagina's vereisen HTTP 200, minstens 500 tekens servertekst en minstens twee h1-h3-koppen. Pass vereist dat alle onderzochte pagina's leesbaar zijn en ieder codeblok een niet-lege taaltag heeft, of dat er geen codeblokken zijn. Gedeeltelijke leesbaarheid of ontbrekende codetaaltags geeft partial; geen leesbare pagina geeft fail; geen docslink geeft skip. Factual_answers en task_success blijven unknown. Historische methoden behouden hun oorspronkelijke API/MCP-toepasbaarheid. AR-READ-04, AR-FIND-02, AR-READ-05. | 10 | Nice-to-have | Emerging |

### WebMCP implementation status

The scanner implements passive detection and quality checks for current WebMCP
declarative and imperative signals in a target site's HTML and fetched scripts.
IsAgentReady also registers page-scoped WebMCP tools for its own LiveViews through
`IsagentreadyWeb.WebMCP`; the available tools depend on whether the user is on a
public scan page or an authenticated monitoring page. The host-based WebMCP Audit
surface reuses the same scan engine with a protocol-focused presentation. These
runtime product interfaces are separate from the passive scanner evidence, and
the scanner does not treat the retired manifest format as current WebMCP evidence.
Experimental WebMCP checkpoint values are diagnostic only. They never contribute to the
stable-core headline, methodology grade, rankings, monitoring thresholds, or default purpose
profile scores.

---

## Categorie 5: Security & Trust (15%)

Voldoet de site aan de security baseline die AI agent protocollen vereisen? Alle grote agent standards (WebMCP, MCP, A2A) vereisen HTTPS. Security headers signaleren betrouwbaarheid naar zowel agents als de AI platforms die ze orkestreren.

| ID | Checkpoint | Technische Specificatie | Punten | Prioriteit | Maturiteit |
|----|-----------|------------------------|--------|-----------|------------|
| 5.1 | HTTPS | Finale URL na redirects gebruikt `https://`. Certificaat is valide (niet verlopen, niet self-signed). Valide betekent: de keten eindigt bij een root in de trust set van de scanner. De TypeScript-scanner vertrouwt de systeemstore van de image samen met de Mozilla-roots die Node meelevert. In de scan runner image (`RUNNER_IMAGE`: `node:22.23.5-slim`, vastgezet op digest) is de systeemstore leeg, dus de trust set is de Node-bundel van 116 roots. De Elixir-scanner gebruikt de systeemstore van zijn image. `tooling/transport/check-image-trust.sh` toont de trust set van een image. | 10 | Critical | Standard |
| ~~5.2~~ | ~~HTTP -> HTTPS redirect~~ | ~~VERWIJDERD - zie design-decisions.md~~ | ~~10~~ | | |
| 5.3 | HSTS header | Response header `Strict-Transport-Security` aanwezig. Check `max-age` >= 31536000 (1 jaar). Bonus: `includeSubDomains`. | 20 | Important | Standard |
| 5.4 | Content-Security-Policy | Response header `Content-Security-Policy` aanwezig met betekenisvolle directives (niet alleen `upgrade-insecure-requests`). | 15 | Important | Standard |
| 5.5 | X-Content-Type-Options | Response header `X-Content-Type-Options: nosniff` aanwezig. Binaire check. | 5 | Important | Standard |
| 5.6 | X-Frame-Options / frame-ancestors | `X-Frame-Options` header aanwezig (DENY of SAMEORIGIN), OF CSP bevat `frame-ancestors` directive. | 5 | Important | Standard |
| 5.7 | CORS configuratie | Emerging bonusprobe op het gevalideerde same-origin API-endpoint uit 4.19. Valideert preflight en GET met dezelfde methode en headers, volgt geen redirects, en controleert ACAO, ACAM, ACAH, credential-wildcards en bewezen dynamische GET-variatie met `Vary: Origin`. Tijdelijke onbeschikbaarheid wordt overgeslagen. | 10 | Nice-to-have | Emerging |
| ~~5.8~~ | ~~Permissions-Policy~~ | ~~VERWIJDERD - controleert browser features (camera, microfoon, geolocatie) die niet relevant zijn voor AI agent readiness~~ | ~~5~~ | | |
| ~~5.9~~ | ~~Rate limiting signals~~ | ~~VERWIJDERD - rate limiting headers zijn API-signalen, niet relevant op een reguliere website homepage. Zie [design-decisions.md](design-decisions.md).~~ | ~~5~~ | | |
| ~~5.10~~ | ~~Certificate transparency~~ | ~~VERWIJDERD - Expect-CT deprecated sinds 2021, verwijderd uit alle browsers~~ | ~~5~~ | | |
| 5.9 | Referrer-Policy | Response header `Referrer-Policy` aanwezig met een waarde anders dan `unsafe-url`. Hernummerd van 5.11. | 10 | Nice-to-have | Standard |
| 5.10 | Tool Definition Security | Scant declaratieve form annotaties (HTML) en manifest tool definitions (JSON) op sensitive data en security issues. Sub-checks: geen sensitive data patterns - JWT, Stripe, GitHub PAT, Bearer, creditcard, password (5pt), tool name/description consistency (2pt), `readOnlyHint` aanwezig (3pt). `:skip` als geen tool definitions. | 10 | Important | Experimental |
| 5.11 | Auto-submit Risk Assessment | Evalueert risico van forms met `toolautosubmit`/`tool-auto-submit`. Pass als geen auto-submit (10pt), pass als alleen search/filter forms (10pt), partial als risky actions (5pt), fail als password/card inputs (0pt). `:skip` als geen forms. | 10 | Important | Experimental |
| 5.12 | OAuth / OIDC Discovery | Authsignalen zijn echte password-inputs, aanmeldknoppen, same-site authlinks of -formulieren, of een `www-authenticate` header. Algemene tekst, scripts en beschrijvende documentatielinks vormen geen authsignaal; expliciete aanmeldacties tellen wel. Links naar subdomeinen van dezelfde site tellen wel. Gepubliceerde metadata wordt ook zonder HTML-authsignalen beoordeeld. Probe in volgorde: `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`. Pass (10pt): document met `issuer` + `authorization_endpoint` + `token_endpoint`. Partial (5pt): document aanwezig maar velden missen. Fail (0pt): niets. Skip (max_score 0) als geen auth signalen. Spec: RFC 8414 + OpenID Connect Discovery 1.0. | 10 | Nice-to-have | Standard |
| 5.13 | OAuth Protected Resource | Conditional op auth signalen. Probe `/.well-known/oauth-protected-resource` en check `WWW-Authenticate` header op homepage. Pass (10pt): document met `resource` + `authorization_servers` keys, OF `WWW-Authenticate` header aanwezig. Partial (5pt): document gevonden maar keys missen. Fail (0pt): niets. Skip (max_score 0) als geen auth signalen. Spec: RFC 9728. | 10 | Nice-to-have | Emerging |
| 5.14 | Agent Auth Readiness | Accepteert gedocumenteerde self-serve API-sleutels met een same-site aanmaaklink en benoemde scopes als alternatief voor OAuth. Complete keydocumentatie geeft pass, ook naast OAuth-metadata; ontbrekende scopes geven partial. Anders combineert de OAuth-route PKCE S256, scopes, protected-resource-metadata of WWW-Authenticate, een geldige auth.md en agent-safe grantmetadata. Zonder authsurface of bruikbare keydocumentatie geeft de check skip. Een auth.md die alleen zegt dat geen account nodig is, maakt de check niet toepasselijk. Geen authenticatie wordt uitgevoerd; auth_flow_completed=false en task_success=unknown. | 10 | Important | Standard |

---

## Scoring Methodologie

### Methodologieversie en evidence

Nieuwe scans gebruiken methodologieversie `2026-10-30` (`Methodology.version/0`). De
registry ondersteunt ook opgeslagen rapporten onder `2026-10-22`, `2026-09-02`, `2026-08-29`, `2026-08-27`,
`2026-08-25` en `2026-08-24` via `Methodology.supported_versions/0`. De actuele registratie bevat
77 readiness-checkpoints plus 5 niet-gescoorde training-exposure checks. Versie 2026-10-22 voegt
1.15 en 4.25 tot en met 4.30 toe. Alle zeven zijn bonus of informational, dus de core-score en de
grade van een scan veranderen niet. De checkpoints
2.5, 3.8, 3.16, 4.2 en 4.8 zijn retired voor nieuwe scans, maar blijven
in de registry beschikbaar voor oude rapporten. Historische scans zonder versie
blijven als `legacy` herkenbaar.
Elk checkpoint bewaart een expliciete evidence tier uit deze specificatie:
`Standard` wordt `standard`, `Emerging` wordt `emerging` en `Experimental` wordt
`experimental`. `supported` is een stabiele tier voor gecontroleerde runtime-verificatie.

Elk checkpoint krijgt ook een `score_role`: `core` voor Standard en Supported, `bonus` voor
Emerging en `informational` voor Experimental. Alleen `core` bepaalt `overall_score`, letter grade
en rankings. Bonus- en informational-progressie blijft zichtbaar onder `score_components` en kan
de headline score niet verhogen of verlagen. Training-exposure checks blijven beleidsinformatie.

De scanner bewaart per scan de positief gedetecteerde surfaces `website`, `api`, `auth`, `mcp` en
`commerce`. Checkpoints met `applicability: detected_surface` gaan alleen in de noemer wanneer een
bijbehorende surface aantoonbaar is gedetecteerd en de checkpointstatus geen `skip` is. De
categoriepercentages worden opnieuw berekend uit uitsluitend toepasselijke core-checkpoints.
Categoriegewichten worden daarna over toepasselijke categorieen genormaliseerd. Bij een checkerfout
zijn de algemene score, grade en betrokken profielen niet beschikbaar. Score en grade zijn niet
beschikbaar totdat alle vereiste categorieen meetbaar zijn. Diagnostiek en de gemeten dekking van
overige categorieen blijven wel zichtbaar.

De vier doelprofielen blijven aparte persisted views op dezelfde checkpointevidence. Zij zijn niet
de headline score en mogen experimentele evidence alleen na een expliciete opt-in meenemen.

Nieuwe scanresultaten bewaren ook overgeslagen checkpoints met `max_score: 0`, evidence tier en
profieltoepasselijkheid. Dit maakt de reden voor niet-toepasselijkheid controleerbaar zonder de
score te veranderen. Historische resultaten waarin deze additive velden of overgeslagen rijen
ontbreken blijven leesbaar en worden niet achteraf aangevuld.

Profielmapping voor `2026-10-22`:

| Profiel | Standaard profielbewijs (Standard, Supported en Emerging) | Experimenteel, niet gescoord |
|---|---|---|
| AI search visibility | 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.15, 2.1, 2.2, 2.3, 2.4, 2.6, 2.7, 2.8, 2.9, 3.1, 3.2, 3.3, 3.5, 3.6, 3.7, 3.12 | 4.26 |
| Browser agent usability | 1.13, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.9, 3.10, 3.11, 3.12, 3.13, 3.14, 3.15, 5.1, 5.3, 5.4, 5.5, 5.6, 5.9 | 4.1, 4.7, 4.9, 5.11 |
| API and tool readiness | 1.9, 1.12, 1.13, 1.14, 4.3, 4.4, 4.5, 4.10, 4.11, 4.17, 4.18, 4.19, 4.20, 4.21, 4.22, 4.23, 4.24, 4.25, 4.28, 4.29, 4.30, 5.1, 5.3, 5.4, 5.5, 5.6, 5.7, 5.9, 5.12, 5.13, 5.14 | 4.1, 4.6, 4.7, 4.9, 4.26, 5.10 |
| Agentic commerce | 1.15, 2.3, 2.9, 4.5, 4.17, 4.22, 4.29, 5.1, 5.3, 5.4, 5.5, 5.6, 5.9, 5.12, 5.13, 5.14 | 4.12, 4.13, 4.14, 4.15, 4.16, 4.27, 5.10, 5.11 |

De code bevat dezelfde mapping als losse checkpoint-ID's, zonder prefix- of tekstheuristiek.
Agentic commerce is niet van toepassing zolang geen van 4.12-4.16 een positieve beschikbare
maximumscore heeft. Wanneer een commercecheck wel van toepassing is, kunnen stabiele
prerequisites zoals OpenAPI en security bijdragen, terwijl experimentele commercechecks in de
publieke standaardscore uitgesloten blijven.

### Per-categorie score

Additieve puntentelling:
```
category_score = sum(earned_points) / sum(available_points) * 100
```

Alle checkpoints zijn additief - geen aftrek onder nul. Binaire checks (bestaat/niet) gebruiken vol-of-nul. Graduele checks gebruiken partial scoring zoals gespecificeerd.

### Totaalscore

Gewogen gemiddelde:
```
overall = (discovery * 0.30) + (structured * 0.20) + (semantics * 0.20) + (protocols * 0.15) + (security * 0.15)
```

De formule gebruikt alleen toepasselijke core-categorieen en deelt hun gewichten door de som van
de toepasselijke gewichten. Bonus en informational evidence staan buiten deze berekening.

### Canonical public report en snapshots

Een voltooid rapport wordt eenmaal geprojecteerd door `Scanning.PublicReport` en als een versieerde
`scans.public_snapshot` opgeslagen. De kolom is tijdens de uitrol nullable: oudere scans vallen
tijdelijk terug op de legacy projectie totdat ze opnieuw zijn voltooid. Een bestaand snapshot kan
door de database niet meer worden gewijzigd. Initial HTML,
`Accept: text/markdown`, API JSON, modern en legacy MCP, A2A en de PDF-renderinput gebruiken die
projectie voor score, issues, methodologie en canonical URLs. De latest route is
`/:locale/scan/*domain_path`; een immutable scansnapshot staat op
`/:locale/scan/*domain_path/snapshots/:scan_id`. Snapshotlookup controleert de volledige UUID en het
genormaliseerde domein.

Bij een complete score worden de Engelse en Nederlandse v1-, v2- en v3-weergaven samen vastgelegd.
V1 en v2 behouden hun gesloten historische wire-contract; v3 voegt de expliciete scorecontext,
genormaliseerde profielen en experimentele evidence toe. Onvolledige huidige scans bewaren alleen
v3, omdat de retained v1- en v2-contracten geen ontbrekende headline score of grade toestaan.
Daardoor blijven vertalingen, scoreberekeningen, toepasselijkheid, issuevolgorde en aanbevelingen
van een historisch rapport gelijk wanneer runtime-methodologie of vertaalcatalogi later veranderen.

Historische scores en methodologieversies worden nooit opnieuw berekend. Deltas zijn alleen
vergelijkbaar als beide scans dezelfde methodologieversie hebben. De browser probe is vervallen
(besluit van 2026-12-03). Een rapport heeft daarom geen browser journey evidence: de lijst
`browser_journeys.evidence` is altijd leeg, op de latest route en in de snapshot.

### Score Kleur

| Bereik | Kleur | Betekenis |
|--------|-------|-----------|
| 0 - 39 | RED | Beleidsband voor lage gemeten dekking. |
| 40 - 69 | ORANGE | Beleidsband voor gedeeltelijke gemeten dekking. |
| 70 - 100 | GREEN | Hoge gemeten dekking binnen deze methodologie. |

### Cijfer

| Bereik | Cijfer | Beschrijving |
|--------|--------|-------------|
| 0 - 19 | F | Methodologieband voor 0 tot 19 procent dekking |
| 20 - 39 | D | Methodologieband voor 20 tot 39 procent dekking |
| 40 - 69 | C | Methodologieband voor 40 tot 69 procent dekking |
| 70 - 79 | B | Methodologieband voor 70 tot 79 procent dekking |
| 80 - 94 | A | Methodologieband voor 80 tot 94 procent dekking |
| 95 - 100 | A+ | Methodologieband voor 95 tot 100 procent dekking |

### Binair vs. Gradueel

| Type | Wanneer | Voorbeelden |
|------|---------|-------------|
| **Binair** | Resource bestaat of niet | robots.txt, HTTPS, llms.txt, lang attribuut |
| **Gradueel** | Kwaliteit/volledigheid varieert | AI crawler directives, image alt text, heading hierarchy, JSON-LD |
| **Bonus** | Emerging evidence buiten de headline score | llms.txt, llms-full.txt, HSTS includeSubDomains |

## Module Structuur

```
lib/isagentready/scanning/
  scanner.ex                          # Orchestrator - roept alle checkers aan, aggregeert
  scoring.ex                          # Gewogen score berekening, score kleur, cijfer
  fetcher.ex                          # HTTP client (Req wrapper, volgt redirects, vangt headers)
  checkers/
    html_analyzer.ex                  # Shared Floki-based HTML analysis (forms, surfaces, security)
    discovery_checker.ex              # Categorie 1: AI Content Discovery (15 checks)
    structured_data_checker.ex        # Categorie 2: Structured Data (8 checks)
    semantics_checker.ex              # Categorie 3: Content & Semantics (14 checks)
    agent_protocol_checker.ex         # Categorie 4 façade en taak-orchestratie
    agent_protocols/                  # WebMCP, A2A, MCP, OpenAPI, discovery, skills, commerce,
                                      # MCP Apps, NLWeb, checkout, SDK/CLI, task access, docs
    security_checker.ex               # Categorie 5: Security & Trust (12 checks)
    training_exposure_checker.ex      # Niet-gescoord: 5 informational checks
  jobs/
    scan_job.ex                       # Oban worker voor async scanning
```

### Checker Behaviour

```elixir
@callback check(url :: String.t(), html :: String.t(), headers :: map()) ::
  %{
    category: String.t(),
    score: non_neg_integer(),
    max_score: non_neg_integer(),
    checkpoints: [checkpoint_result()]
  }

@type checkpoint_result :: %{
  id: String.t(),           # bijv. "1.1"
  name: String.t(),         # bijv. "robots.txt aanwezig"
  status: :pass | :partial | :fail | :skip,
  score: non_neg_integer(),
  max_score: non_neg_integer(),
  details: String.t(),      # Menselijk leesbare uitleg
  reason_code: String.t() | nil,    # Stabiele snake_case-code bij fail of partial
  observed: map(),          # Gemeten waarden (url, http_status, aantallen) als JSON-map
  recommendation: String.t() | nil  # Hoe te fixen (als niet pass)
}
```

---

## Data Model

Een scan resultaat slaat op:

- **scans**: `id`, `url`, `domain`, `overall_score`, `grade`, `scanned_at`, timestamps
- **scan_categories**: `scan_id`, `category` (enum), `score`, `max_score`, `weight`
- **scan_checkpoints**: `scan_category_id`, `checkpoint_id` (bijv. "1.1"), `name`, `status` (enum: pass/partial/fail/skip), `score`, `max_score`, `details`, `reason_code` (nullable string), `observed` (map, default `%{}`), `recommendation`

---

## Concurrentievoordeel

Wat wij checken dat concurrenten niet doen:

| Check | Categorie |
|-------|-----------|
| WebMCP Declarative annotaties | Agent Protocols |
| A2A Agent Card (`.well-known/agent-card.json` + legacy `agent.json`) | Agent Protocols |
| MCP Server Card per SEP-1649 (`.well-known/mcp.json`) | Agent Protocols |
| `llms.txt` en `llms-full.txt` | AI Content Discovery |
| `agents.json` (Wildcard AI) | Agent Protocols |
| WebMCP form quality + interactive surface coverage | Agent Protocols |
| Tool definition security + auto-submit risk | Security & Trust |
| SSR detectie | Content & Semantics |
| AI-specifieke crawler directives in robots.txt | AI Content Discovery |
| Link response headers (RFC 8288) | AI Content Discovery |
| Content Signals (IETF draft) in robots.txt | AI Content Discovery |
| API Catalog (RFC 9727 linkset) | Agent Protocols |
| Agent Skills index (cloudflare RFC v0.2.0) | Agent Protocols |
| OAuth Discovery + OAuth Protected Resource | Security & Trust |
| Web Bot Auth signature directory (informational) | Training Exposure |
| Commerce stack: x402, MPP, UCP, ACP, AP2 (conditional) | Agent Protocols |

---

## Bronnen

Dit document is gebaseerd op uitgebreid onderzoek van:

- [WebMCP W3C Specification](https://webmachinelearning.github.io/webmcp/)
- [WebMCP Chrome 146 Early Preview](https://developer.chrome.com/blog/webmcp-epp)
- [WebMCP Implementation Guide](https://www.halmob.com/blog/implementing-webmcp-chrome-146)
- [llms.txt Specification](https://llmstxt.org/)
- [A2A Protocol](https://a2a-protocol.org/latest/specification/)
- [MCP Specification](https://modelcontextprotocol.io/specification/2026-07-28)
- [AGENTS.md](https://agents.md/)
- [OWASP Secure Headers](https://owasp.org/www-project-secure-headers/)
- Concurrentieanalyse van WordLift, HubSpot AEO, LLMClicks, Firecrawl, en 10+ andere tools

## Training Exposure (niet-gescoord)

5 informatieve checks die rapporteren over hoe blootgesteld de site is aan AI-training en bot-verificatie. Deze tellen NIET mee in de score.

| ID | Check | Specificatie |
|----|-------|--------------|
| te.1 | Common Crawl presence | Query Common Crawl CDX API; rapporteer of domein voorkomt in laatste index. |
| te.2 | Training crawler blocking | Parse robots.txt voor Disallow regels voor 8 training crawlers (GPTBot, CCBot, Google-Extended, Bytespider, ClaudeBot, meta-externalagent, Amazonbot, Applebot-Extended). |
| te.3 | TDMRep declaration | `GET /.well-known/tdmrep.json`. Rapporteer aanwezigheid van W3C TDM Reservation Protocol policies. |
| te.4 | ai.txt policy | `GET /ai.txt`. Rapporteer of een ai.txt usage policy bestaat. |
| te.5 | Web Bot Auth signature directory | `GET /.well-known/http-message-signatures-directory`. Rapporteer of de site een Web Bot Auth key directory publiceert (IETF-werkgroep webbotauth, `draft-ietf-webbotauth-httpsig-protocol`). |

Retired 2.5, Retired 3.8, Retired 3.16, Retired 4.2 en Retired 4.8 blijven alleen
leesbaar voor historische snapshots. WebMCP-outcomes zijn experimenteel en niet gescoord. De
browser probe is vervallen (besluit van 2026-12-03).

Gewichten en grade-banden zijn expliciete versioned policy choices. Deze statische score voorspelt geen succesvolle agenttaak.

_Laatste update: 2026-09-03_

---

## Verified monitoring contract

Monitoring is private, accountless, and controlled by someone who can make a change for the site. The guided browser flow asks for a website URL and email address, sends a one-time email link, and establishes a revocable opaque browser session after confirmation. It then asks the visitor to confirm site control through either a DNS setting or the exact HTTPS file `/.well-known/isagentready-verification.txt`. The temporary verification value expires after 24 hours. Confirmed control is valid for 30 days and is rechecked before expiry. Browser copy describes this as confirming that the visitor manages the site, not as proof of legal ownership.

The versioned API remains a separate contract. `POST /api/v1/monitoring/sites` immediately returns its one-time bearer management token, HTTPS file URL, and exact file value in the JSON response. The API does not email that token and does not support DNS confirmation. Only the token digest is stored. The file is checked through the same pinned, SSRF-safe outbound transport as scans.

The browser setup has five visible steps: confirm email, confirm site management, choose a starting point, review the automatic alert reasons and choose the scheduled-check frequency, then activate monitoring. A starting point contains a bounded set of selected stable readiness checks. Passed and partial checks can be selected at their current level. A failed check cannot be used as a required minimum until it improves. The overall score is context only and is never an alert threshold.

Daily or weekly means scheduled checks, not continuous monitoring and not an email after every check. An alert is created only when a selected check falls below its saved starting-point level, when it returns to that level, when measurement changes require review, or when site verification or delivery needs action. A scan that cannot finish creates no new readiness conclusion and preserves the dated last valid result. Alert delivery state is recorded separately and never changes the readiness conclusion.

Supplemental evidence, such as optional owner-provided outcome observations, is non-scoring. The browser probe is dropped (owner decision of 2026-12-03), so no browser-task evidence exists. It never changes readiness scores, grades, rankings, selected-check statuses, thresholds, or monitoring conclusions. Empty supplemental evidence is omitted from the browser dashboard.

Each scheduled run points to an append-only policy version, its baseline scan, and the current persisted scan evidence. A policy selects one methodology profile, stable required checkpoint IDs, minimum statuses, and optional owner-approved exceptions. Exceptions must name a required check, include a reason, and expire within 90 days. Experimental evidence cannot be required by schema version `1`.

The evaluator compares only persisted evidence with the same methodology version. A methodology version change produces a neutral `methodology_changed` result with both scan IDs and versions. It does not produce a readiness regression or a failing CI response. A correction of a rule inside one version gives the same neutral result when the scan has a score and only checks with a corrected rule lost their minimum status. Selecting a reviewed new baseline requires an explicit new policy version.

Monitoring status responses map persisted conclusions to HTTP status:

| State | HTTP status | Meaning |
|-------|-------------|---------|
| Awaiting scan | 202 | The logical schedule slot exists but evidence is not terminal |
| Success | 200 | Stable policy requirements pass |
| Methodology changed | 200 | Review and explicitly select a new baseline |
| Policy failure | 412 | One or more unexcepted stable requirements fail |
| Scan or evaluation error | 503 | Readiness was not evaluated |

Notifications are persisted as alerts and per-channel deliveries before sending. Email channels require an explicit POST confirmation. Webhooks require HTTPS in production, receive an initial signed verification event, and are verified only after a successful response. Webhook delivery uses exact JSON bytes signed as `<unix_timestamp>.<body>` with HMAC-SHA256. Redirects are disabled for signed POST requests.

Scheduled scans share the PostgreSQL scan-quota transaction boundary. Quota deferral preserves the original logical `scheduled_for` value, while the next normal cadence advances from that value to avoid drift. Ownership is rechecked seven days before expiry, and three consecutive exact-proof failures stop scheduling and record an ownership-loss edge.

---

## Versioned benchmark research

The State of the Agent-Ready Web report describes a fixed sample of eligible, previously submitted public sites. It is not an estimate of all websites. A cohort is selected deterministically by normalized industry and a stored SHA-256 seed, then locked before any rescan is scheduled. Failed, unavailable, blocked, or methodology-mismatched members remain in the denominator and are never replaced.

Every report wave pins one cohort version, methodology version, profile, analysis version, intended rescan time, and actual evidence window. The published aggregate snapshot is immutable. Public HTML and API responses read that snapshot instead of recalculating old research with current code. A snapshot has no browser-task outcomes, because the browser probe is dropped.

Comparisons are permitted only when the cohort, methodology, profile, and analysis versions match. The public report shows the selection cutoff, denominators, attrition, limitations, and publication timestamp near its first chart. Every chart has a table alternative.

## Owner-controlled outcome evidence

Private outcome routes require the existing management bearer token plus verified, unexpired ownership. Raw import bodies are not parsed before authorization. Search Console imports use a bounded `IARSC1` envelope containing separate official English `Dates.csv` and `Filters.csv` exports. Crawler imports use the documented canonical RFC 4180 CSV header. Arbitrary server log formats, ZIP files, query exports, page exports, XLSX files, and Google account access are not supported.

Imports aggregate before persistence. Raw IP addresses, full user agents, paths, referers, queries, request bodies, cookies, authorization values, and uploaded bytes are discarded. Search Console provenance is an owner assertion and uses `America/Los_Angeles` source days. Crawler logs use UTC, so displayed comparisons include a day-boundary caveat.

Crawler identity requires both an explicit user-agent rule and an applicable provider-published CIDR snapshot. Provider sources refresh as one complete registry set. A partial refresh cannot activate. A match is labeled `matched provider-published range snapshot`, not cryptographic attestation. Search, training, and user-triggered crawler purposes remain distinct.

Nginx, Apache, and CDN exports must be converted locally by the owner to this exact header before upload:

```csv
occurred_at,client_ip,method,host,path,status,user_agent,referer
```

Map the server timestamp to ISO 8601 with an explicit offset, the effective request host to `host`, and only the origin-form request target to `path`. Do not include cookies, proxy headers, authorization, request bodies, or arbitrary extra columns. CDN adapters must use the original connecting client address only when the owner can establish that field's provenance.

Intervention timelines and before-and-after windows are descriptive. They use the phrases `observed association` and `before and after`, set `causal_claim` to `false`, and never claim a readiness change caused search, crawler, or referral outcomes. Seasonality, content, campaigns, platform changes, crawler infrastructure, measurement changes, and other factors may explain observed changes.

### External discoverability observations

Owner-authorized provider exports can be imported as bounded JSON through the existing management
bearer token after ownership verification. Each observation stores the probe-set version, provider,
model or engine, locale, prompt identifier and hash, observed URL, position or found status,
summary, evidence source, observation time and bounded provenance. Raw provider credentials and
out-of-scope sites are rejected.

Discoverability observations are experimental, provider-neutral, non-scored and non-causal. They
never change scan scores, grades, rankings or checkpoint statuses. The private outcome timeline may
show descriptive before-and-after associations, always with `causal_claim: false`. Automated
provider adapters are outside the current contract.

## AgentReady evidence boundary (2026-10-30)

AR relations are not conformance certificates. The v3 public report includes `ar_assessment` with per-practice verification limits, recorded checkpoint outcomes and explicit unknowns for expected answers, Act applicability and task completion. Evaluation follows Find, Read, Act. A failed bonus MUST remains visible independently of headline grade. Old reports retain their original outcomes and scores. See [methodology.md](methodology.md#verification-scope) for the full evidence contract.
