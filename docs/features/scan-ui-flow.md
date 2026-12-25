# Scan UI Flow

> **Historical note:** This document describes the superseded Phoenix LiveView scan UI flow. For the current TypeScript scan page and `2027-01` methodology, see [docs/architecture/scan-page.md](../architecture/scan-page.md) and [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Actuele gebruikers- en datastroom van een publieke scan, van live voortgang tot een deelbaar resultaat.

## Publieke routes

De router stuurt alle scanresultaten via dezelfde `ScanLive`:

```text
/{locale}/scan/{domain}
/{locale}/scan/{domain}/snapshots/{scan_uuid}
```

- De eerste route is de actuele route. Zij wijst altijd naar de nieuwste publieke scan voor het genormaliseerde domein.
- De snapshotroute is een onveranderlijke verwijzing naar precies een scan-ID.
- Domeinen worden centraal genormaliseerd door `Isagentready.PublicScanRoutes`. Schema, hoofdletters, spaties en een voorloop `www.` leveren zo dezelfde publieke identiteit op.
- Scan history staat op de resultaatpagina. Er is geen aparte `/history`-route.
- Een vergelijking gebruikt `?compare_to={scan_uuid}` op de actuele route of snapshotroute.

Gebruik altijd `PublicScanRoutes.latest_path/2` en `PublicScanRoutes.snapshot_path/3`. Bouw publieke scanpaden niet lokaal opnieuw op.

## Live flow

1. De scaninvoer roept `Scanning.initiate_scan/2` aan.
2. De actuele route laadt de nieuwste scan en abonneert een verbonden LiveView op `scan:{scan.id}`.
3. Pending en running scans tonen queue- en checkerprogressie.
4. Alleen PubSub-events waarvan `scan_id` gelijk is aan de actieve scan mogen de pagina wijzigen.
5. Na afronding wordt precies het scan-ID uit het terminale event binnen hetzelfde domein geladen en wordt de resultaatprojectie opnieuw opgebouwd.
6. Een snapshot abonneert niet op voortgang, accepteert geen live updates en heeft geen rescanactie.

Deze ID-binding voorkomt dat een vertraagd event van een oude scan de huidige uitslag overschrijft.

## Resultaatprojectie

`Isagentready.Scanning.PublicReport` bewaakt twee expliciete contracten. Externe API-, MCP-, A2A-, Markdown- en rapportconsumers blijven op de gesloten v1-projectie. `ScanLive` gebruikt de rijkere v2-presentatie met toepasbaarheid en exacte score-impact.

```elixir
report =
  if snapshot? do
    PublicReport.build_snapshot_v2(scan, domain, locale: locale)
  else
    PublicReport.build_v2(scan, domain, locale: locale)
  end

presentation = ResultPresenter.present(report, source_categories: scan.categories)
```

`build_v2/3` mag actuele, kwalitatieve browserevidence opnemen. `build_snapshot_v2/3` laat die veranderlijke evidence bewust weg. In beide gevallen blijft `browser_journeys.included_in_score` false. `build/3`, `build_snapshot/3` en `output_schema/0` blijven het backwards-compatible v1-contract leveren.
Bij completion bewaart `Scanning` beide locales en beide schema-versies in `scans.public_snapshot`; de snapshotroute leest die payload. Scans zonder payload tijdens de uitrol gebruiken tijdelijk de legacy projectie.

## Toepasbaarheid en scoring

Toepasbaarheid wordt bepaald uit de methodologieversie, gedetecteerde surfaces, checkpointstatus en scorerol.

- Elk checkpoint bevat `applicable`, `score_role` en `surface_applicability`.
- Elke categorie bevat de ruwe `score` en `max_score`, plus `applicable_score`, `applicable_max_score` en `applicable`.
- Overgeslagen of niet-toepasselijke checks tellen niet mee in de toepasselijke noemer.
- Een categorie zonder toepasselijke core-checks wordt niet gebruikt als sterkste of zwakste categorie.
- Alleen mislukte of gedeeltelijke, toepasselijke checks worden actiepunten.
- Voor historische methodologieen zonder volledige metadata gelden niet-overgeslagen checks met een positieve maximumscore als toepasbaar. Een ontbrekende scorerol valt terug op core.

De hoofdscore is de overall stable-core score. Emerging en informational resultaten staan apart in `score_breakdown` en verhogen de hoofdscore niet.

Dit voorkomt de tegenstrijdige toestand waarin een categorie 100/100 toont terwijl er tegelijk een scorebepalende mislukte check staat.

## Readiness-profielen

De resultaatsamenvatting toont een stable-core tegel en de opgeslagen methodologieprofielen.

- De stable-core tegel toont de canonieke overall score en alle toepasselijke checks.
- Een profieltegel toont de bij de scan opgeslagen profielscore en de toepasselijke punten.
- Het kiezen van een profiel is een lens. De detailweergave beperkt zich tot categorieen met checkpoints voor dat profiel.
- Een profielselectie herberekent of herschrijft de overall stable-core score niet.
- `aria-pressed` maakt de actieve lens ook voor assistieve technologie duidelijk.

## Actieplan en exacte impact

`ResultPresenter` rangschikt acties op hun effect op de gewogen stable-core score. Elk issue bevat:

```text
score_impact.score_before
score_impact.score_after
score_impact.score_delta
score_impact.exact_score_delta
```

`score_before` en `score_after` zijn de afgeronde overall scores. `exact_score_delta` bewaart het niet-afgeronde gewogen verschil voor stabiele sortering. De UI toont per actie de afgeronde overall puntenwinst en telt losse afrondingen niet op tot een misleidende totaalschatting.

De volgorde is eerst score-impact, daarna prioriteit en ID als stabiele tie-breaker.

## Progressieve detailweergave

Categorieen gebruiken native `<details>`-elementen. De server rendert eerst alleen de samenvatting. Bij de eerste `toggle` naar open stuurt de `ProgressiveDisclosure`-hook eenmalig `materialize_category` met de categorie naar `ScanLive`.

`loaded_categories` is een `MapSet` en bewaart welke bodies al zijn gematerialiseerd. Daarna blijft de body server-rendered aanwezig. Zo blijft de initiele HTML compact zonder de semantiek, toetsenbordbediening of serverautoriteit van de disclosure te verliezen.

De samenvatting van een categorie toont het label, een metaregel (gewicht, telling van mislukte en gedeeltelijke core-checks, aantal bonuskansen) en de score met een korte balk. Een categorie zonder beoordeelde core-check toont "Niet beoordeeld" in plaats van 0/100, omdat de overall score zo'n categorie overslaat. De balk staat in een `phx-update="ignore"`-container met de score in de id. Een LiveView-patch verwijdert de `in-view`-class dan niet, dus de balk animeert maar een keer.

De WebMCP-variant materialiseert alle categorieen direct, omdat die consumer een complete serverweergave nodig heeft.

Radarvisualisaties laden pas nadat de omringende disclosure open is. De configuratie bevat doelen als `cat-{category}`, zodat een categorie via de visualisatie bereikbaar blijft.

## Scan history en vergelijking

- Desktop toont de geschiedenis inline.
- Mobile gebruikt een compacte native disclosure en veroorzaakt geen horizontale scroll.
- Elk item navigeert naar de volledige snapshotroute en markeert het huidige scan-ID met `aria-current="page"`.
- Het huidige item toont een badge "Current" en heeft geen vergelijkknop. Het geselecteerde vergelijkitem toont "Comparing".
- Een vergelijking toont scoreverschil, opgeloste punten, nieuwe issues en categorieveranderingen in een compacte disclosure. Checkpoints tonen hun ID en naam.
- Scans met verschillende methodologieversies worden expliciet als niet vergelijkbaar gemarkeerd. Een niet-vergelijkbare vergelijking is een gewone rij zonder disclosure.
- Een categorie zonder toepasbare checkpoints (maximum 0) telt als 0 procent. Zo'n categorie maakt een vergelijking niet ongeldig.

## Delen, SEO en snapshotidentiteit

Deelknoppen, canonical URL, Open Graph metadata, breadcrumb JSON-LD en WebPage JSON-LD moeten dezelfde identiteit gebruiken.

Alleen afgeronde scans met een gemeten score en graad krijgen `index, follow`. Ontbrekende, lopende, mislukte, geannuleerde en onvolledige resultaten krijgen `noindex, follow`, voor beide talen en voor snapshots.

De sitemap bevat een domein alleen als de actuele scan een gemeten resultaat heeft. Een oudere score in de ranglijst houdt een mislukte nieuwe scan niet in de sitemap.

Voor de actuele route:

```text
canonical: /{locale}/scan/{domain}
og:image:  /og/scan/{domain}
```

Voor een snapshot:

```text
canonical: /{locale}/scan/{domain}/snapshots/{scan_uuid}
og:image:  /og/scan/{domain}?scan_id={scan_uuid}
```

De OG-generator haalt bij `scan_id` precies die publieke scan op en gebruikt een snapshot-specifieke cache. Een gedeelde snapshot kan daardoor niet later het beeld, de score of de JSON-LD-identiteit van de nieuwste scan overnemen.

## Verificatie

Minimale regressiedekking:

- actuele en snapshotroutes, inclusief domeinnormalisatie;
- afwijzen van een snapshot-ID dat niet bij het domein hoort;
- negeren van stale PubSub-events;
- applicability-aware categorieen, statistieken en actiepunten;
- stable-core en profiellenzen zonder scoremutatie;
- eenmalige lazy materialization van categorieen;
- toetsenbordbediening van disclosures en radar;
- consistente share-, canonical-, JSON-LD- en snapshot-OG-URLs;
- responsive resultaat- en historyweergave zonder horizontale overflow.

_Laatste update: 2026-08-26_
