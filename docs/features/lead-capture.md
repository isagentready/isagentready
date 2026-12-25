# Lead Capture en rapportverificatie

> **Historical note:** This document describes the superseded Elixir lead capture implementation. For the current TypeScript architecture and `2027-01` methodology, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md) and [docs/architecture/rendering.md](../architecture/rendering.md).

> E-mailcapture voor een persoonlijk PDF-rapport. Elk rapportverzoek vereist bewijs voor precies de huidige aanvraag, ook als het e-mailadres al eerder is geverifieerd.

## Modules

```text
lib/isagentready/leads.ex
lib/isagentready/leads/lead.ex
lib/isagentready/scanning.ex
lib/isagentready/scanning/report_request.ex
lib/isagentready/leads/jobs/email_job.ex
lib/isagentready/scanning/jobs/report_job.ex
lib/isagentready_web/live/lead_form_component.ex
lib/isagentready_web/controllers/lead_controller.ex
lib/isagentready_web/controllers/report_controller.ex
```

## Gebruikersflow

1. Op een afgerond scanresultaat opent de gebruiker de optionele disclosure voor een gedetailleerd rapport.
2. Het formulier valideert e-mail en optionele bedrijfsnaam en past lead-rate-limiting toe.
3. `Leads.find_or_create_lead/1` maakt of vindt de lead.
4. `Scanning.request_report/3` maakt of vindt een duurzaam verzoek voor exact deze combinatie van scan en lead.
5. De verificatiemail bevat een ondertekend token met zowel `lead_id` als `report_request_id`.
6. `LeadController.verify/2` accepteert het token alleen als het verzoek nog pending is en bij dezelfde lead hoort.
7. Na succesvolle verificatie wordt alleen dat report request aan de rapportqueue toegevoegd.
8. De rapportjob genereert het PDF-bestand. Afronding bewaart rapport en requeststatus en plant de report-ready e-mail atomair.
9. De downloadroute valideert een afzonderlijk, tijdgebonden downloadtoken.

Er is geen directe download of rapportgeneratie voordat de huidige aanvraag is bewezen.

## Verificatiecontract

Nieuwe rapportverzoeken gebruiken uitsluitend een request-bound token:

```elixir
%{
  "lead_id" => lead.id,
  "report_request_id" => request.id
}
```

`Leads.verify_report_request/1` controleert:

- de handtekening en maximale leeftijd van het token;
- dat lead en report request bestaan;
- dat `request.lead_id` gelijk is aan de lead uit het token;
- dat de requeststatus `:pending` is.

Pas daarna wordt `email_verified_at` gezet of bevestigd en geeft de functie de gevalideerde request terug.

Een eerder geverifieerde lead slaat dit contract niet over. Ook die lead ontvangt voor een nieuw verzoek een token dat aan de huidige request is gebonden. Een token voor scan A mag geen rapport voor scan B starten.

Legacy tokens met alleen een lead-ID blijven verifieerbaar voor rolling deployments, maar starten geen rapportjob. Zij verlenen dus geen bewijs voor een nieuw report request.

## Leadidentiteit en mutatie

Leads worden case-insensitive op e-mail gededupliceerd.

- Voor een nog niet geverifieerde lead mag een ontbrekende bedrijfsnaam bij een later formulier worden aangevuld.
- Voor een al geverifieerde lead wijzigt een nieuw, nog onbewezen formulier de bedrijfsnaam niet.
- Onjuiste, verlopen, al verwerkte of niet-passende requesttokens leveren geen rapportwerk op.
- Unsubscribed leads ontvangen geen verificatie- of rapportmail.

Hiermee kan iemand die alleen een bekend e-mailadres invult niet ongemerkt de identiteit van die lead wijzigen.

## Duurzaam report request

`ReportRequest` is de grens tussen formulier, verificatie en generatie. De request bewaart:

- `scan_id`;
- `lead_id`;
- locale;
- status.

De combinatie van scan en lead is idempotent. Herhaald indienen vindt dezelfde request en dubbele Oban-jobs worden op `report_request_id` gededupliceerd.

De locale blijft aan de pending request gekoppeld en bepaalt de taal van verificatie, rapport en report-ready e-mail.

## Controllerflow

```elixir
case Leads.verify_report_request(token) do
  {:ok, _lead, request} ->
    Scanning.enqueue_report_generation(request)

  {:error, :expired_token} ->
    # Toon verlopen verificatie

  {:error, :invalid_token} ->
    # Alleen legacy e-mailverificatie proberen, zonder rapportgeneratie
end
```

De redirect na verificatie is locale-aware. De controller vertrouwt niet op `scan_id`, `lead_id` of locale uit queryparameters.

## Achtergrondtaken

### Verificatiemail

De `EmailJob` laadt zowel lead als request opnieuw. Alleen een request waarvan `lead_id` overeenkomt wordt gebruikt om een request-bound mail te sturen.

### Rapportgeneratie

De `ReportJob` ontvangt `report_request_id` en de opgeslagen locale. Hij resolveert scan en lead via de request, in plaats van losse browserparameters te vertrouwen.

### Afronding

`Scanning.complete_report_request/2` voert in een transactie uit:

1. lock en herlaad de request;
2. maak of hergebruik het rapport voor scan en lead;
3. plan de report-ready e-mail;
4. markeer de request als completed.

Dit voorkomt een completed request zonder rapport of een rapport zonder geplande levering.

## Privacy en beveiliging

| Onderdeel | Gedrag |
|---|---|
| Minimale data | E-mail is verplicht, bedrijfsnaam is optioneel |
| Doelbinding | Data wordt gebruikt voor verificatie en levering van het gevraagde rapport |
| Rate limiting | Het LiveComponent limiteert aanvragen per client-IP |
| Verificatietoken | Ondertekend, tijdgebonden en request-bound |
| Downloadtoken | Afzonderlijk en tijdgebonden |
| E-maillinks | Een GET toont alleen een bevestigingspagina. Pas een POST met CSRF-token verifieert of schrijft uit. Mailscanners die links openen, wijzigen zo niets |
| Uitschrijven | Ondertekende unsubscribe-route, waarna e-mailjobs stoppen. Het token blijft tien jaar geldig |
| One-click (RFC 8058) | `POST /unsubscribe/:token` werkt zonder sessie en zonder CSRF-token. Alleen het ondertekende token geeft toegang |
| Deduplicatie | Lead op e-mail, request op scan plus lead, jobs op request-ID |

## Verificatie

Minimale regressiedekking:

- een nieuw verzoek maakt een request-bound verificatiejob;
- een bestaande geverifieerde lead moet de huidige request nog steeds bewijzen;
- een token voor een andere lead of request wordt geweigerd;
- een completed, verlopen of ongeldig requesttoken start geen rapportjob;
- een legacy leadtoken verifieert alleen e-mail en start geen rapport;
- een onbewezen formulier wijzigt de bedrijfsnaam van een geverifieerde lead niet;
- herhaald indienen en herhaalde jobuitvoering blijven idempotent;
- de gekozen locale blijft behouden tot en met levering;
- unsubscribed leads ontvangen geen e-mail;
- een GET op een verificatie- of unsubscribe-link wijzigt niets;
- een one-click POST op de URL uit `List-Unsubscribe` werkt zonder CSRF-token;
- rapport, requeststatus en delivery-job worden atomair afgerond.

_Laatste update: 2026-08-26_
