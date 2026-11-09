# Naloga 4 — integracija Google Gemini LLM

## Namen in zahteve

Naloga v obstoječo aplikacijo React + Vite + TypeScript dodaja stran **AI Hockey Analyst** na poti `/ai-analyst`. Uporabnik izbere domačo in gostujočo ekipo, tip analize, statistično obdobje ter neobvezno vprašanje. Analiza se ne izvede ob nalaganju strani, ampak šele po kliku na gumb.

Rešitev je namenoma lokalna fakultetna demonstracija. Ne uporablja backenda, strežniških funkcij ali nove infrastrukture. To pomeni, da Vite spremenljivko `VITE_GEMINI_API_KEY` vgradi v brskalniški JavaScript in jo uporabnik lahko vidi. Takšna rešitev **ni primerna za produkcijo**.

## Google Gemini integracija

Uporabljen je uradni paket `@google/genai`. Konfiguracija se bere iz korenske datoteke `.env`:

```dotenv
VITE_GEMINI_API_KEY=...
VITE_GEMINI_MODEL=gemini-3.8-flash
```

Model je mogoče zamenjati z `VITE_GEMINI_MODEL`; privzeta vrednost je `gemini-3.8-flash`. Ključ ni zapisan v kodi, se ne izpisuje v konzolo, `.env` pa je izključen iz Gita. Po spremembi `.env` je treba ponovno zagnati Vite. Prejšnji `gemini-2.5-flash` ni več na voljo novim uporabnikom. Pri migraciji na Gemini 3.8 je odstranjen tudi stari parameter `temperature`, skladno z [uradnimi migracijskimi navodili](https://ai.google.dev/gemini-api/docs/latest-model).

Gemini API ponuja Free Tier, vendar so razpoložljivost modelov, omejitve zahtevkov in kvote odvisne od aktualnih Googlovih pravil ter projekta API ključa. UI posebej prepozna HTTP 429 oziroma sporočila o porabljeni kvoti in uporabniku predlaga ponovni poskus. Aktualne omejitve je treba preveriti v [uradni dokumentaciji Gemini](https://ai.google.dev/gemini-api/docs/rate-limits).

## Uporabniški vnosi

- domača NHL ekipa;
- gostujoča NHL ekipa (ista ekipa je onemogočena v drugem seznamu);
- tip: `Match Prediction`, `Team Comparison` ali `Goalie Analysis`;
- obdobje: zadnjih 5 tekem, zadnjih 10 tekem ali trenutna sezona;
- neobvezno vprašanje oziroma poudarek (največ 500 znakov).

## NHL statistika

Seznam ekip in statistika prihajata neposredno iz javnega `https://api-web.nhle.com/v1/`:

- `/standings/now` — ekipe in agregati trenutne sezone;
- `/club-schedule-season/{abbr}/{seasonId}` — zaključene tekme za zadnjih 5/10 tekem;
- `/club-stats/{abbr}/{seasonId}/2` — trenutna sezonska statistika vratarjev.

Zunanji payloadi se pred uporabo preverijo z Zod. Za zadnje tekme se upoštevajo samo zaključene tekme rednega dela z dejanskim rezultatom. Statistika vratarjev vedno pokriva trenutno sezono, kar je izrecno zapisano v podatkih za prompt. Če en vir odpove, vrednost ostane `null` oziroma je dodano opozorilo; številke se ne izmišljajo.

Polja endpointov so bila v živo preverjena 9. novembra 2026. NHL nima zagotovljene javne pogodbe za te poti, zato lahko prihodnja sprememba sheme povzroči kontrolirano napako validacije.

NHL API ne vrača glave `Access-Control-Allow-Origin`, zato ga brskalnik z naslova `localhost` ne more klicati neposredno. React uporablja relativno pot `/nhl-api/v1`, ki jo lokalni Vite `dev` oziroma `preview` proxy posreduje na `https://api-web.nhle.com/v1`. Proxy sledi tudi NHL preusmeritvam (na primer `/standings/now` na datumirano pot) znotraj lokalnega Node procesa, da zunanji `Location` ne pride nazaj do brskalnika. To je samo lokalna razvojna nastavitev, ne dodaten aplikacijski backend. Statičnega `dist` imenika zato ni dovoljeno odpreti neposredno brez `npm run preview`.

## Dinamični prompt

Funkcija `buildAnalysisPrompt(input, statistics)` združi vse izbire uporabnika, njegovo vprašanje in validirano NHL statistiko. Različni vhodi zato ustvarijo različen prompt. Model dobi navodilo, naj uporablja samo priložene podatke, ne izmišljuje igralcev, poškodb ali statistike ter ob manjkajočih podatkih zniža samozavest.

Skrajšan primer:

```text
You are an evidence-based NHL hockey analyst.
Create a Match Prediction for New York Rangers (away) at Boston Bruins (home).
Statistics period requested: Last 5 games.
Custom question or focus: Focus on recent defensive form.
Use only the NHL statistics supplied below. Never invent players, injuries,
starters, results, or statistics.
Validated NHL statistics: { ... }
```

## Strukturiran JSON in deserializacija

Klic Gemini uporablja MIME tip `application/json` in JSON Schema (`responseJsonSchema`). Zahtevana oblika je:

```json
{
  "homeTeam": "Boston Bruins",
  "awayTeam": "New York Rangers",
  "analysisType": "Match Prediction",
  "summary": "Primer povzetka na osnovi priloženih statistik.",
  "predictedWinner": "Boston Bruins",
  "confidence": "medium",
  "homeStrengths": ["Primer prednosti"],
  "awayStrengths": ["Primer prednosti"],
  "keyFactors": ["Razlika v formi"],
  "goalieAnalysis": null,
  "disclaimer": "Statistična analiza ni zagotovilo ali stavni nasvet."
}
```

Tok obdelave je:

```text
Gemini tekst → JSON.parse → Zod validacija → AIAnalysis.fromJSON()
→ instanca razreda → kartice React → AIAnalysis.toJSON()
```

`AIAnalysis` kopira sezname pri deserializaciji in serializaciji. Neveljaven JSON, manjkajoča polja, dodatna polja in nedovoljena vrednost `confidence` se varno zavrnejo. Validirani JSON je v UI na voljo v razširljivem razdelku.

## Lokalni zagon in demonstracija

1. Uporabi Node.js 22 ali novejši in izvedi `npm install`.
2. V korenski `.env` dodaj `VITE_GEMINI_API_KEY`; model je neobvezen.
3. Zaženi `npm run dev` in odpri `/ai-analyst`.
4. Izberi različni ekipi, obdobje in tip analize.
5. Dodaj vprašanje, klikni **Generate Analysis** in pokaži kartice ter validirani JSON.
6. Za prikaz obravnave napake začasno uporabi neveljaven ključ ali počakaj na odziv kvote; ključa ne prikazuj na posnetku.

Preverjanje projekta:

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

Testi uporabljajo mock Gemini odgovor in ne porabljajo API kvote oziroma ne potrebujejo interneta.
