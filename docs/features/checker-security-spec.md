# Security Checker Specification

> **Historical note:** This document describes the superseded Elixir security checker. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

> Categorie 5: Security & Trust (15%). Checkt of de site voldoet aan de security baseline die AI agent protocollen vereisen. HTTPS is verplicht voor alle grote agent standards.

## Module

```
lib/isagentready/scanning/checkers/security_checker.ex
```

## Overzicht

12 checkpoints, met conditional checks voor tool definitions, auto-submit risk, OAuth discovery, OAuth Protected Resource, en Agent Auth Readiness. Grotendeels HTTP header checks. Elke website krijgt een non-zero score in deze categorie omdat HTTPS en baseline headers universeel toepasbaar zijn.

> **Beslissing:** Checkpoint 5.2 (HTTP→HTTPS redirect) is verwijderd. Vrijwel alle moderne sites gebruiken HTTPS; de extra HTTP request is het niet waard. Zie [design-decisions.md](design-decisions.md).
>
> **Beslissing:** Checkpoint 5.10 (Expect-CT / Certificate Transparency) is verwijderd. De Expect-CT header is deprecated sinds 2021 en verwijderd uit alle major browsers (Chrome 107+). Geen enkel modern site zou deze moeten implementeren. Zie [design-decisions.md](design-decisions.md).
>
> **Beslissing:** Checkpoint 5.7 (CORS) is emerging bonusbewijs voor een gevalideerd same-origin API-endpoint. Het verandert de stable-coreheadline en doelprofielen niet. Zonder toepasbaar API-endpoint wordt de check overgeslagen.
>
> **Beslissing:** Checkpoint 5.8 (Permissions-Policy) is verwijderd. Controleert browser features (camera, microfoon, geolocatie) die niet relevant zijn voor AI agent readiness. Zie [design-decisions.md](design-decisions.md).

## Benodigde Data

| Data | Bron |
|------|------|
| Response headers | `page.headers`: genormaliseerd naar lowercase keys |
| Final URL | `page.final_url`: na redirects |
| SSL info | `page.ssl`: HTTPS status, certificaat validatie |
| Redirect chain | `page.redirect_chain`: voor HTTP→HTTPS check |

Alleen de Fetcher response nodig. Geen extra HTTP requests (behalve `check_https_redirect` via Fetcher).

---

## Checkpoint 5.1: HTTPS (10 punten)

> **Herverdeeld (feb 2026):** HTTPS verlaagd van 25→10 punten. 100% van de top 50 NL sites scoort HTTPS: geen differentiatie meer. Vrijgekomen 15 punten herverdeeld naar HSTS (+5), CSP (+5), Referrer-Policy (+5).

### Logica

```elixir
defp check_https(page) do
  is_https = page.ssl.enabled
  valid_cert = page.ssl.valid_certificate

  cond do
    is_https and valid_cert ->
      %{id: "5.1", name: "HTTPS", status: :pass, score: 10, max_score: 10,
        details: "Site is bereikbaar via HTTPS met geldig certificaat.",
        recommendation: nil}

    is_https and not valid_cert ->
      %{id: "5.1", name: "HTTPS", status: :partial, score: 4, max_score: 10,
        details: "HTTPS actief maar certificaat is ongeldig (verlopen of self-signed).",
        recommendation: "Vernieuw je SSL certificaat. Gebruik Let's Encrypt voor gratis certificaten."}

    true ->
      %{id: "5.1", name: "HTTPS", status: :fail, score: 0, max_score: 10,
        details: "Site gebruikt geen HTTPS.",
        recommendation: "Schakel HTTPS in. Alle AI agent protocollen (WebMCP, MCP, A2A) vereisen HTTPS. Gebruik Let's Encrypt voor gratis SSL certificaten."}
  end
end
```

---

## ~~Checkpoint 5.2: HTTP → HTTPS Redirect~~ (VERWIJDERD)

> Verwijderd: zie [design-decisions.md](design-decisions.md). Vrijwel alle moderne sites gebruiken HTTPS; de extra HTTP request is het niet waard.

---

## Checkpoint 5.3: HSTS Header (20 punten)

### Logica

```elixir
defp check_hsts(page) do
  hsts = Map.get(page.headers, "strict-transport-security", "")

  if hsts == "" do
    %{id: "5.3", name: "HSTS header", status: :fail, score: 0, max_score: 20,
      details: "Geen Strict-Transport-Security header gevonden.",
      recommendation: "Voeg HSTS header toe:\nStrict-Transport-Security: max-age=31536000; includeSubDomains"}
  else
    max_age = extract_max_age(hsts)
    has_subdomains = String.contains?(String.downcase(hsts), "includesubdomains")

    cond do
      max_age >= 31_536_000 and has_subdomains ->
        %{id: "5.3", name: "HSTS header", status: :pass, score: 20, max_score: 20,
          details: "HSTS actief met max-age=#{max_age} en includeSubDomains.",
          recommendation: nil}

      max_age >= 31_536_000 ->
        %{id: "5.3", name: "HSTS header", status: :partial, score: 16, max_score: 20,
          details: "HSTS actief met max-age=#{max_age}. Overweeg includeSubDomains.",
          recommendation: "Voeg includeSubDomains toe aan je HSTS header voor extra bescherming."}

      max_age > 0 ->
        %{id: "5.3", name: "HSTS header", status: :partial, score: 10, max_score: 20,
          details: "HSTS actief maar max-age=#{max_age} is te kort (minimum: 31536000 / 1 jaar).",
          recommendation: "Verhoog max-age naar minstens 31536000 (1 jaar):\nStrict-Transport-Security: max-age=31536000; includeSubDomains"}

      true ->
        %{id: "5.3", name: "HSTS header", status: :fail, score: 0, max_score: 20,
          details: "HSTS header aanwezig maar max-age is 0 of ongeldig.",
          recommendation: "Stel een geldige max-age in:\nStrict-Transport-Security: max-age=31536000; includeSubDomains"}
    end
  end
end

defp extract_max_age(hsts) do
  hsts
  |> String.downcase()
  |> String.split(";")
  |> Enum.find_value(0, fn part ->
    trimmed = String.trim(part)
    if String.starts_with?(trimmed, "max-age=") do
      trimmed |> String.replace_leading("max-age=", "") |> String.trim() |> String.to_integer()
    end
  end)
end
```

---

## Checkpoint 5.4: Content-Security-Policy (15 punten)

### Logica

```elixir
@trivial_csp_directives ~w(upgrade-insecure-requests block-all-mixed-content)

defp check_csp(page) do
  csp = Map.get(page.headers, "content-security-policy", "")

  if csp == "" do
    %{id: "5.4", name: "Content-Security-Policy", status: :fail, score: 0, max_score: 15,
      details: "Geen Content-Security-Policy header gevonden.",
      recommendation: "Voeg een CSP header toe. Start minimaal met:\nContent-Security-Policy: default-src 'self'; script-src 'self'"}
  else
    directives = csp |> String.split(";") |> Enum.map(&String.trim/1) |> Enum.reject(& &1 == "")
    meaningful = Enum.reject(directives, fn d ->
      Enum.any?(@trivial_csp_directives, fn trivial -> String.starts_with?(d, trivial) end)
    end)

    if length(meaningful) > 0 do
      %{id: "5.4", name: "Content-Security-Policy", status: :pass, score: 15, max_score: 15,
        details: "CSP header aanwezig met #{length(meaningful)} betekenisvolle directive(s).",
        recommendation: nil}
    else
      %{id: "5.4", name: "Content-Security-Policy", status: :partial, score: 5, max_score: 15,
        details: "CSP header aanwezig maar bevat alleen triviale directives (#{Enum.join(directives, ", ")}).",
        recommendation: "Breid je CSP uit met restrictieve directives:\nContent-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'"}
    end
  end
end
```

---

## Checkpoint 5.5: X-Content-Type-Options (5 punten)

### Logica

```elixir
defp check_xcto(page) do
  xcto = Map.get(page.headers, "x-content-type-options", "")

  if String.downcase(String.trim(xcto)) == "nosniff" do
    %{id: "5.5", name: "X-Content-Type-Options", status: :pass, score: 5, max_score: 5,
      details: "X-Content-Type-Options: nosniff is ingesteld.",
      recommendation: nil}
  else
    %{id: "5.5", name: "X-Content-Type-Options", status: :fail, score: 0, max_score: 5,
      details: "X-Content-Type-Options header ontbreekt of is niet 'nosniff'.",
      recommendation: "Voeg toe:\nX-Content-Type-Options: nosniff"}
  end
end
```

---

## Checkpoint 5.6: X-Frame-Options / frame-ancestors (5 punten)

### Logica

```elixir
defp check_frame_options(page) do
  xfo = Map.get(page.headers, "x-frame-options", "") |> String.downcase()
  csp = Map.get(page.headers, "content-security-policy", "") |> String.downcase()
  has_frame_ancestors = String.contains?(csp, "frame-ancestors")

  cond do
    xfo in ["deny", "sameorigin"] ->
      %{id: "5.6", name: "X-Frame-Options / frame-ancestors", status: :pass, score: 5, max_score: 5,
        details: "X-Frame-Options: #{String.upcase(xfo)} is ingesteld.",
        recommendation: nil}

    has_frame_ancestors ->
      %{id: "5.6", name: "X-Frame-Options / frame-ancestors", status: :pass, score: 5, max_score: 5,
        details: "CSP frame-ancestors directive is ingesteld.",
        recommendation: nil}

    true ->
      %{id: "5.6", name: "X-Frame-Options / frame-ancestors", status: :fail, score: 0, max_score: 5,
        details: "Geen clickjacking bescherming gevonden.",
        recommendation: "Voeg toe:\nX-Frame-Options: DENY\nOf gebruik CSP: Content-Security-Policy: frame-ancestors 'none'"}
  end
end
```

---

## Checkpoint 5.7: CORS Configuration (10 bonusbewijspunten)

De check gebruikt uitsluitend het door 4.19 gevalideerde same-origin API-endpoint. De probe voert een
preflight uit voor dezelfde methode en headers als de echte request en volgt voor geen van beide
requests redirects. De response moet de probe-origin, methode en niet-safelisted headers toestaan.
Wildcard-origin met credentials faalt. Een specifieke origin die aantoonbaar dynamisch varieert moet
op de cachebare GET-response `Vary: Origin` publiceren. Een vaste specifieke allowlist kan zonder dat
bewijs niet als onveilig worden afgekeurd.

Transportfouten en tijdelijke 408, 429 en 5xx responses leveren `:skip` op. Definitieve preflight- of
responseweigeringen leveren `:fail` op. Observaties bevatten alleen begrensde, toegestane headers en
nooit credentials. De check heeft score role `bonus` en draagt niet bij aan de stable-coreheadline,
methodologiegrade, rankings, monitoring of standaarddoelprofielen.

---

## ~~Checkpoint 5.8: Permissions-Policy~~ (VERWIJDERD)

> Verwijderd: Permissions-Policy controleert browser features (camera, microfoon, geolocatie) die niet relevant zijn voor AI agent readiness. Zie [design-decisions.md](design-decisions.md).

---

## ~~Checkpoint 5.9: Rate Limiting Signals~~ (VERWIJDERD)

> Verwijderd: rate limiting headers zijn API-signalen, niet relevant voor website homepages. Sites penaliseren voor het ontbreken van headers die alleen zinvol zijn bij daadwerkelijke rate limiting is oneerlijk. Zie [design-decisions.md](design-decisions.md).

---

## ~~Checkpoint 5.10: Certificate Transparency~~ (VERWIJDERD)

> Verwijderd: Expect-CT is deprecated sinds 2021 en verwijderd uit alle major browsers (Chrome 107+). Sites penaliseren voor het ontbreken van een deprecated header is oneerlijk. Zie [design-decisions.md](design-decisions.md).

---

## Checkpoint 5.9: Referrer-Policy (10 punten)

> Hernummerd van 5.11 na verwijdering van Certificate Transparency en Rate Limiting Signals.

### Logica

```elixir
defp check_referrer_policy(headers) do
  case Map.get(headers, "referrer-policy") do
    nil ->
      %{id: "5.9", name: "Referrer-Policy", status: :fail, score: 0, max_score: 10,
        details: "Referrer-Policy header is not set.",
        recommendation: "Add a Referrer-Policy header (e.g., strict-origin-when-cross-origin or no-referrer)."}

    "unsafe-url" ->
      %{id: "5.9", name: "Referrer-Policy", status: :fail, score: 0, max_score: 10,
        details: "Referrer-Policy is set to 'unsafe-url' which leaks full URLs to third parties.",
        recommendation: "Change Referrer-Policy from 'unsafe-url' to a safer value like 'strict-origin-when-cross-origin' or 'no-referrer'."}

    value ->
      %{id: "5.9", name: "Referrer-Policy", status: :pass, score: 10, max_score: 10,
        details: "Referrer-Policy is set to '#{value}'.",
        recommendation: nil}
  end
end
```

---

## Puntenverdeling Overzicht

| ID | Checkpoint | Max | Type |
|----|-----------|-----|------|
| 5.1 | HTTPS | 10 | Binair + certificaat |
| ~~5.2~~ | ~~HTTP → HTTPS redirect~~ | ~~10~~ | ~~VERWIJDERD~~ |
| 5.3 | HSTS header | 20 | Gradueel (max-age + subdomains) |
| 5.4 | Content-Security-Policy | 15 | Gradueel (directives) |
| 5.5 | X-Content-Type-Options | 5 | Binair |
| 5.6 | X-Frame-Options / frame-ancestors | 5 | Binair |
| 5.7 | CORS configuration | 10 | Emerging bonusbewijs voor gevalideerde API |
| ~~5.8~~ | ~~Permissions-Policy~~ | ~~5~~ | ~~VERWIJDERD (niet relevant voor AI readiness)~~ |
| ~~5.9~~ | ~~Rate limiting signals~~ | ~~5~~ | ~~VERWIJDERD (niet relevant voor homepages)~~ |
| ~~5.10~~ | ~~Certificate transparency~~ | ~~5~~ | ~~VERWIJDERD (Expect-CT deprecated)~~ |
| 5.9 | Referrer-Policy (was 5.11) | 10 | Binair + onveilige waarden |
| **Stable-coretotaal** | | **Dynamisch** | Alleen toepasselijke core-checks |

> **Let op:** max_score is 75 (niet 100). De scoring normalisatie `score/max_score * 100` zorgt automatisch voor correcte schaling naar 0-100.

## Test Strategie

```elixir
# test/isagentready/scanning/checkers/security_checker_test.exs
describe "check_https" do
  test "pass: HTTPS with valid certificate"
  test "partial: HTTPS with invalid certificate"
  test "fail: no HTTPS"
end

describe "check_hsts" do
  test "pass: max-age >= 31536000 with includeSubDomains"
  test "partial: sufficient max-age without includeSubDomains"
  test "partial: max-age too short"
  test "fail: no HSTS header"
end

describe "check_csp" do
  test "pass: meaningful CSP directives"
  test "partial: only trivial directives"
  test "fail: no CSP header"
end

describe "check_xcto" do
  test "pass: nosniff"
  test "fail: missing header"
end

describe "check_frame_options" do
  test "pass: X-Frame-Options DENY"
  test "pass: X-Frame-Options SAMEORIGIN"
  test "pass: CSP frame-ancestors"
  test "fail: no clickjacking protection"
end

describe "check_cors" do
  test "pass: no CORS header (secure default)"
  test "pass: specific origin"
  test "partial: wildcard"
end

describe "check_referrer_policy (5.9, was 5.11)" do
  test "pass: safe policy"
  test "fail: unsafe-url"
  test "fail: missing"
end

describe "i18n" do
  test "all detail strings are in English (no Dutch)"
end
```

_Laatste update: 2026-02-27_
