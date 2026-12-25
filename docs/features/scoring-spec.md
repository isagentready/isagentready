# Scoring Specification

> **Historical note:** This document describes the superseded Elixir scoring engine. For the current `2027-01` TypeScript methodology and scoring rules, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Berekent gewogen scores, score kleuren, en letter grades op basis van checker resultaten. Pure functies zonder side effects.

## Module

```
lib/isagentready/scanning/scoring.ex
```

## Public API

```elixir
Scoring.score_scan(category_results,
  methodology_version: "2026-10-22",
  surfaces: ["website", "api"]
)

Scoring.calculate_category_percentage(category)
Scoring.calculate_overall(categories)
Scoring.letter_grade(score)
Scoring.category_weights()
Scoring.category_checkpoint_counts()
Scoring.checkpoint_count()
Scoring.informational_checkpoint_count()
```

## Gewichten

```elixir
@category_weights %{
  discovery: 0.30,
  structured_data: 0.20,
  semantics: 0.20,
  agent_protocols: 0.15,
  security: 0.15
}
```

## Berekeningen

### Methodologie 2026-10-22

Versie 2026-10-22 voegt zeven checks toe voor de agentready.org-praktijken die de scanner nog niet
dekte (1.15 en 4.25 tot en met 4.30). Alle zeven zijn bonus of informational. De core-score en de
grade van een scan veranderen dus niet. Versie 2026-09-02 blijft leesbaar voor opgeslagen
rapporten; de nieuwe checks zijn in die versie niet actief.

De methodologie verrijkt ieder checkpoint met drie onafhankelijke dimensies:

| Veld | Waarden | Effect |
|------|---------|--------|
| `score_role` | `core`, `bonus`, `informational` | Alleen core bepaalt headline score en rankings |
| `maturity` | `essential`, `recommended`, `emerging` | Stuurt uitleg en prioritering, niet een tweede scoreformule |
| `surfaces` | `website`, `api`, `auth`, `mcp`, `commerce` | Activeert detected-surface checks alleen na positieve classificatie |

Standard en Supported evidence hebben `score_role: core`. Emerging evidence is bonus. Experimental
evidence is informational. Bonus en informational resultaten blijven zichtbaar in
`score_components`, maar wijzigen `overall_score` en `letter_grade` nooit.

### Toepasselijke per-categorie score

Voor elke categorie worden alleen checkpoints geselecteerd die `core` zijn, bij de gedetecteerde
surfaces horen en niet `skip` zijn:

```elixir
category_percentage = applicable_core_score / applicable_core_max_score * 100
```

Een categorie zonder toepasselijke core-checkpoints valt uit de gewichtsnoemer. Een gecrashte of
getimede-out checker maakt de algemene score, grade en betrokken profielen niet beschikbaar. De
diagnostiek en gemeten dekking van de overige categorieen blijven zichtbaar.

### Overall score met categorie-renormalisatie

```elixir
total_weight = sum(weight for every category with applicable_core_max_score > 0)

overall = round(
  sum(category_percentage * category_weight / total_weight)
)
```

De persisted `score_components` bevatten:

- `stable_core`: headline percentage plus toepasselijke verdiende en maximale punten;
- `emerging`: afzonderlijke bonusadoptie, met `score: null` als niets toepasselijk is;
- `informational`: afzonderlijke experimentele voortgang, eveneens buiten headline en rankings.

### UI Score Color

Scorekleuren zijn presentatielogica en geen functie van `Scanning.Scoring`. De web- en
PDF-renderers gebruiken dezelfde grenzen:

| Bereik | Kleur | Betekenis |
|--------|-------|-----------|
| 0 – 39 | :red | Lage gemeten dekking binnen deze methodologie. |
| 40 – 69 | :orange | Middelhoge gemeten dekking binnen deze methodologie. |
| 70 – 100 | :green | Hoge gemeten dekking binnen deze methodologie. |

### Letter Grade

```elixir
def letter_grade(score) when score >= 95, do: "A+"
def letter_grade(score) when score >= 80, do: "A"
def letter_grade(score) when score >= 70, do: "B"
def letter_grade(score) when score >= 40, do: "C"
def letter_grade(score) when score >= 20, do: "D"
def letter_grade(_score), do: "F"
```

| Bereik | Grade | Beschrijving |
|--------|-------|-------------|
| 95 – 100 | A+ | Methodologieband voor 95 tot 100 procent dekking |
| 80 – 94 | A | Methodologieband voor 80 tot 94 procent dekking |
| 70 – 79 | B | Methodologieband voor 70 tot 79 procent dekking |
| 40 – 69 | C | Methodologieband voor 40 tot 69 procent dekking |
| 20 – 39 | D | Methodologieband voor 20 tot 39 procent dekking |
| 0 – 19 | F | Methodologieband voor 0 tot 19 procent dekking |

De gewichten en grade-banden zijn expliciete, versiegebonden policy choices. De statische score
meet toepasselijke signalen en voorspelt geen succesvolle agenttaak.

## Bron van waarheid voor aantallen

`Scoring.category_checkpoint_counts/0` is de enige public-copy bron. De actuele registratie is:

| Categorie | Geregistreerde checkpoints |
|-----------|---------------------------:|
| Discovery | 15 |
| Structured Data | 8 |
| Semantics | 14 |
| Agent Protocols | 28 |
| Security | 12 |
| **Totaal gescoord of als adoption evidence geregistreerd** | **77** |
| Training Exposure informational | 5 |

Deze aantallen beschrijven het scannercontract, niet de noemer van iedere site. Applicability kan
de actuele core-noemer verkleinen zonder het contractaantal te wijzigen.

## Edge Cases

| Scenario | Gedrag |
|----------|--------|
| Geen toepasselijke core-checkpoints in categorie | Categorie valt uit de gewichtsnoemer |
| Checker timeout/crash met `.error` placeholder | Score en grade zijn niet beschikbaar; diagnostiek blijft zichtbaar |
| Alle checkers falen | Score en grade zijn `nil` |
| Score exact op grenswaarde (40, 70) | Grenswaardes zijn inclusief aan de bovenkant (40 = :orange, 70 = :green) |
| Floating point afroning | `round/1` voor finale integer score |

### Applicability versus checkerfalen

Gewichtsrenormalisatie is uitsluitend voor inhoudelijk niet-toepasselijke categorieen. Het is geen
foutafhandeling. Een API- of commercecategorie zonder gedetecteerde surface kan buiten de noemer
vallen. Als een checker had moeten draaien maar faalde, maakt de `.error` placeholder de algemene
score, grade en betrokken profielen niet beschikbaar. Dit onderscheid voorkomt zowel onterechte
penalties voor irrelevante checks als een gefabriceerde score op onvolledige evidence.

## Test Strategie

```elixir
describe "score_scan/2" do
  test "emerging failures do not reduce stable core"
  test "renormalizes category weights across applicable stable categories"
  test "makes the score unavailable when a checker fails"
  test "removes detected-surface skips from the denominator"
  test "reports bonus and informational components separately"
end

describe "contract counts" do
  test "checker output counts match category_checkpoint_counts"
  test "the public total matches every registered scored checkpoint"
end

describe "letter_grade/1" do
  test "covers every boundary from F through A+"
end
```

### Doctest Voorbeelden

```elixir
iex> Scoring.calculate_category_percentage(%{score: 7, max_score: 10})
70.0

iex> Scoring.checkpoint_count()
70

iex> Scoring.checkpoint_count(:agent_protocols)
22

iex> Scoring.letter_grade(73)
"B"
```

_Laatste update: 2026-09-03_

### Methodologie 2026-10-30

De correcties veranderen wat de scanner waarneemt, niet het onafhankelijke scorebeleid. Gewichten, maximale punten en scorerollen blijven gelijk aan 2026-10-22. Dezelfde checkpointuitkomsten geven dezelfde score. Nieuwe, gecorrigeerde metingen kunnen wel een andere score opleveren. `ar_assessment` staat los van de grade: technische checks, ook een bonus-MUST, blijven zichtbaar zonder conformiteit of taaksucces te claimen. Historische rapporten behouden hun oorspronkelijke versie, score en uitkomsten.
