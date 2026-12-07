# Lighthouse voor agents: begrippen

Deze begrippen gelden voor de readinessaudit voor developers en webbureaus bij oplevering. De audit toont scores, bewijs en dekking voor de onderzochte pagina's.

## Audit en bewijs

**Agentperformance (werkterm)**:
Technische geschiktheid van een website voor agents, beoordeeld met document- en responsechecks. Deze werkterm betekent hier geen gemeten snelheid of slagingspercentage van echte agenttaken.
_Vermijd_: gemeten agentprestaties, bewezen taakvoltooiing.

**Readinessaudit**:
Een beoordeling van de onderzochte technische voorwaarden, met expliciete meetdekking, bevindingen en bewijs. Een readinessscore voorspelt geen werkelijk agentgedrag.
_Vermijd_: bewijs van AI-zichtbaarheid, bewijs van agentgebruik.

**Site-audit**:
Een readinessaudit van ontdekte openbare pagina's binnen één site. De aangegeven dekking bepaalt op welke pagina's de bevindingen betrekking hebben.
_Vermijd_: garantie dat iedere pagina op een site is onderzocht.

**Sitegemiddelde**:
Het gelijkgewogen gemiddelde van de headlinescores van de onderzochte pagina's. Dit gemiddelde is niet beschikbaar als een onderzochte pagina geen volledige score heeft.

**Hersteltaak**:
Een gegroepeerde bevinding met betrokken URL's, bewijs en hersteladvies. Dezelfde bevinding op meerdere pagina's bewijst geen gedeelde templatefout.

**Waargenomen botverkeer**:
Bestaande requests van geïdentificeerde bots in server- of CDN-logs. Deze requests bewijzen geen voltooide agenttaak, citatie of omzet.
_Vermijd_: agenttaaksucces, AI-zichtbaarheid.

## Gerelateerde bronnen

- Meetgrens: geen echte agentuitvoering.
- [Huidige scanner](scanner-specification.md).
- [Huidige scoremethodologie](scoring-spec.md).
- [Site-audits](site-audits.md).
