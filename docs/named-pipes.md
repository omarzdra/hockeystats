# Naloga 6 — Named Pipes in NHL Goalie Comparison

## Namen

NHL Goalie Comparison uporablja **dejanske NHL podatke**, lokalni REST API in
samostojen proces Hockey Statistics Worker. API pridobi posamezne nastope obeh
vratarjev, jih validira in normalizira, nato jih pošlje po poimenovani cevi.
Worker sam izračuna statistike in po isti cevi vrne rezultat. Brskalnik ne
izvaja statističnih izračunov in ne dostopa neposredno do NHL JSON endpointov.

Ni vnaprej pripravljenega seznama igralcev ali demonstracijskih statistik.
Sintetični podatki so samo v `test/fixtures/`. Prejšnji demo endpoint je odstranjen.
Funkcionalnost je brezplačna, brez API ključev, baze in novih storitev.

## Arhitektura in poimenovane cevi

Poimenovana cev je lokalni dvosmerni IPC kanal. Node `net.createServer()`
posluša imenovano pot, `net.connect()` se poveže nanjo. Windows pot je
`\\.\pipe\hockeystats-analytics`, v TypeScript zapisana s `String.raw`.
Linux/macOS uporabljata `hockeystats-analytics.sock` v OS začasni mapi.
Referenca: [Node net IPC](https://nodejs.org/api/net.html#ipc-support).

```mermaid
sequenceDiagram
    participant UI as React UI
    participant API as Lokalni API / Named Pipe Client (proces A)
    participant NHL as NHL javni API
    participant Worker as Statistics Worker (proces B)
    UI->>API: POST /api/v1/goalie-comparison (ID-ja in filtri)
    API->>NHL: Player landing + game-log obeh vratarjev
    NHL-->>API: Dejanski JSON odgovori
    API->>API: Zod validacija, normalizacija, izbira zadnjih N tekem
    API->>Worker: COMPARE_GOALIES, NDJSON prek OS cevi
    Worker->>Worker: Lastni izračuni iz posameznih nastopov
    Worker-->>API: Rezultat, razlike, requestId, PID, izmerjen čas
    API-->>UI: JSON rezultat + igralca + metapodatki virov
```

Proces A je obstoječi Node HTTP strežnik iz Naloge 5 na portu 8080, dopolnjen
z REST vmesnikom. Prejšnje RPC metode ostajajo dostopne. Proces B je ločen
Node proces; med njima **ni HTTP, TCP porta, gRPC ali WebSocket povezave**.
Vite posreduje `/api` iz brskalnika na lokalni API.

## Preverjeni zunanji viri

Živi HTTP 200 odzivi in polja so preverjeni **30. 11. 2026**:

| NHL endpoint | Dejansko uporabljena polja |
| --- | --- |
| `https://api-web.nhle.com/v1/season` | Polje številčnih ID-jev sezon; vir izbire sezon |
| `https://api.nhle.com/stats/rest/en/goalie/summary` | `data[].playerId`, `goalieFullName`, `teamAbbrevs`, `total` za paginacijo |
| `https://api-web.nhle.com/v1/player/{id}/landing` | `playerId`, `position`, `firstName.default`, `lastName.default`, `headshot`, `teamLogo`, `currentTeamAbbrev` |
| `https://api-web.nhle.com/v1/player/{id}/game-log/{season}/{type}` | `seasonId`, `gameTypeId`, `gameLog[].gameId`, `gameDate`, `opponentAbbrev`, `shotsAgainst`, `goalsAgainst`, `toi`, `decision`, `shutouts` |

Summary se uporablja **le za imenik**, ne kot vhod že izračunanih statistik.
Query uporablja `isAggregate=false`, `isGame=false`, `start`, `limit=100` in
`cayenneExp=seasonId=... and gameTypeId=...`. Vsi rezultati se paginirajo,
igralci deduplicirajo po playerId, ekipe združijo. Seznam zajame vratarje z
nastopi v izbrani sezoni in tekmovanju. Igralec brez nastopov tam ni dodan na silo.

Preverjena sta tudi
`https://api-web.nhle.com/v1/edge/goalie-detail/8476883/now` in referenca
[NHL API Reference](https://github.com/Zmalski/NHL-API-Reference).
Edge ni potreben za izračune te naloge in ga aplikacija ne kliče.

Preverjeni game-log primeri vključujejo redni del 2026/27 in končnico 2025/26
Andreja Vasilevskega ter nastop Michala Postave brez odločitve. Minimalni
zajeti odgovori z URL in časom so v `test/fixtures/nhl-goalie-samples.json`.
Fotografije in trenutna ekipa prihajajo iz landing; ekipa ob izbiri igralca
prikazuje summary izbrane sezone, kar je lahko drugače kot trenutna ekipa.

Privzeta sezona se izbere iz NHL seznama glede na koledar v America/New_York
(nova sezona od septembra), ne iz trdo zapisane vrednosti. Na dan preverjanja
je to 20262027. ID-ji, zaporednost let, `gameType=2|3`, igralčev položaj `G`
in identiteta vrnjene sezone/igralca se preverijo pred uporabo.

## Podatkovni tok in normalizacija

`server/nhl/goalies.ts` je adapterska meja po vzorcu obstoječega NHL adapterja.
Vhodne sheme dovolijo dodatna upstream polja, zahtevajo pravilne tipe uporabljenih
polj in ohranijo manjkajoče vrednosti kot `null`.

- `saves = shotsAgainst - goalsAgainst`, kadar sta oba podatka znana.
- `toi` se preveri kot `MM:SS`; sekunde so 00–59. `59:57` je **59,95 minute**,
  `69:03` pa 69,05 minute. To niso decimalno zapisane minute NHL.
- Negativne številke, goli večji od strelov, neveljaven datum/čas, podvojene tekme
  in nekonsistentni seštevki so zavrnjeni. Izrecen nastop z `00:00` je izločen
  kot DNP po preverjanju, da nima strelov.
- Odločitve: `W` zmaga, `L` poraz v rednem delu, `O` poraz v OT/SO, `T` zgodovinski
  neodločen izid. V dejanskem NHL game-log je pri nastopu brez odločitve ključ
  `decision` izpuščen: to se normalizira v `ND`. Izrecni `null` ostane neznan.
- Uradni per-game `shutouts: 0|1` se normalizira v potrditev `false|true`.
  Samo nič prejetih golov v delnem nastopu ne pomeni shutouta. Potrjeni NHL
  shutout lahko ima manj kot 60 minut zaradi praznih vrat, zato ne uporabljamo
  napačnega pravila »TOI mora biti najmanj 60« za uradni kredit.
- Nastopi so urejeni po datumu in gameId. Šele nato API izbere zadnjih 5/10/20.
  0 pomeni vse razpoložljive nastope; če jih je manj kot N, uporabi dejansko število.

Oba normalizirana game-loga gresta v eni JSON zahtevi po cevi. API in UI ne
izvajata agregatnih formul. Predikcijski model in MoneyPuck ostajata ločena.

## IPC protokol in procesa

Vsako sporočilo je JSON z novo vrstico `\n` (NDJSON). Medpomnilnik sestavi
delne prejeme in obravnava več sporočil v enem dogodku `data`. UTF-8 dekoder
ohrani razdeljene večbajtne znake. Posamezen okvir in REST telo sta omejena
na 256 KiB; zunanji NHL JSON na 4 MiB. Game-log ima največ 100 nastopov.

Worker podpira `ANALYZE_GOALIE`, `COMPARE_GOALIES` in `PING`. Ostane aktiven po
zaprtju odjemalca, podpira več zahtev na povezavi in nove povezave. Beleži ime,
PID, povezavo, requestId, akcijo, izmerjeni čas, poslani odgovor in napake.
Pri SIGINT/SIGTERM zapre sockete in strežnik. Neaktivni socket zapre po 30 s.
Odjemalec za zahtevo odpre novo asinhrono povezavo in jo po odgovoru zapre.

Skrajšan prikaz normalizirane zahteve z **dejansko zajetim nastopom**
(primer prikazuje `ANALYZE_GOALIE`; primerjava vsebuje `payload.first` in `second`):

```json
{
  "requestId": "unique-request-id",
  "action": "ANALYZE_GOALIE",
  "payload": {
    "goalieId": "8476883",
    "season": "20262027",
    "games": [{
      "gameId": "2026020416", "date": "2026-11-28", "opponent": "FLA",
      "shotsAgainst": 17, "goalsAgainst": 1, "saves": 16,
      "minutesPlayed": 60, "decision": "W", "shutout": false
    }]
  }
}
```

Odgovor ohrani isti requestId:

```json
{
  "requestId": "unique-request-id",
  "success": true,
  "transport": "named-pipe",
  "data": {"kind":"analysis","analysis":{"gamesPlayed":1,"shotsAgainst":17,"totalSaves":16,"goalsAgainst":1,"savePercentage":94.11764705882352,"goalsAgainstAverage":1}},
  "metadata": {"processingTimeMs":0.42,"workerPid":12345}
}
```

To je **skrajšan** odgovor: dejanski vsebuje vse statistike, `perGame`,
`lastFive`, `coverage`, `trend`, best/worst ID-je. PID in čas v tem prikazu sta
ilustrativna; v izvedbi sta dejanski vrednosti, čas izmerjen s `performance.now()`.
Primerjava vrne `kind: comparison`, obe analizi in `differences` za vse metrike
(prvi minus drugi), vključno z `savePercentageDifference` za združljivost.
Napaka workerja ima `success:false`, `error:{code,message}` in metapodatke.

## Formule v Statistics Workerju

| Statistika | Izračun / semantika |
| --- | --- |
| Games Played | Število dejansko poslanih nastopov po filtriranju |
| Shots Against, Total Saves, Goals Against, Minutes | Vsota vrednosti nastopov |
| SV% | `totalSaves / shotsAgainst × 100`, uteženo po strelih, ne povprečje odstotkov |
| GAA | `goalsAgainst × 60 / minutesPlayed`, vključuje dejanske OT in delne nastope |
| Average Saves | `totalSaves / gamesPlayed` |
| Wins, Losses, OT Losses | Štetje odločitev W, L, O; ND ni poraz |
| Shutouts | Število potrjenih per-game shutout kreditov |
| SV% standard deviation | Populacijski `sqrt(sum((SV_i - mean(SV))²) / n)`, odstotne točke, n ≥ 2 |
| Zadnjih pet | Enake agregatne formule za zadnjih največ pet izbranih nastopov |
| Trend | Uteženi SV% zadnjih pet minus predhodnih največ pet; stabilno pod 0,1 pp |
| Best/worst | SV%, nato število obramb; nastopi brez izračunljivega SV% so izločeni |
| Razlike | Prva minus druga vrednost za vsak ključ `Summary`; manjkajoče → null |

Ničelni imenovalec pomeni `null`. Če agregatu manjka obvezna vhodna vrednost
kateregakoli izbranega nastopa, je ta agregat `null` (brez delnih vsot, ki bi bile
prikazane kot popolne). Npr. manjkajoči streli ne izničijo znanih prejetih golov,
onemogočijo pa skupni SV%. Za graf, ranking in odklon se lahko uporabljajo samo
nastopi z znanim per-game SV%; `coverage` navede njihovo število.
Prazni nabori imajo 0 nastopov/vsot/odločitev, nedoločene stopnje pa `null`.
Shutouts so `null` brez dokazov o kreditih. Manjši standardni odklon opisuje
konsistentnost, ne nujno boljše kakovosti. Obremenitev in ekipni kontekst sta
pomembna; UI razlikuje »More« za obremenitev od kazalnika »Higher/Lower is better«.

## Lastni REST API

| Metoda in pot | Odgovor |
| --- | --- |
| GET `/api/v1/goalie-comparison/seasons` | `{data:{seasons,currentSeason},sources}` |
| GET `/api/v1/goalie-comparison/goalies?season=20262027&gameType=2` | `{data: [{goalieId,name,team}],sources}` |
| GET `/api/v1/goalie-comparison/players/:id` | `{data:{goalieId,name,team,headshot,teamLogo},sources}` |
| GET `/api/v1/goalie-comparison/status` | Dejanski PING prek cevi |
| POST `/api/v1/goalie-comparison` | IPC odgovor + `players`, `selection`, `sources` |

POST telo:

```json
{"firstId":"8476883","secondId":"8481611","season":"20262027","gameType":2,"limit":10}
```

Opcijski requestId sicer ustvari API s crypto.randomUUID; UI pošlje svojega.
Frontend pošilja ID-je in filtre, **ne statistik**. `selection` vsebuje še
`firstAvailable` in `secondAvailable`, zato UI pokaže dejanski obseg.

Statusi: 400 neveljaven vhod, 404 igralec/upstream zapis ali pot ne obstaja,
413 preveliko telo, 422 worker zavrne podatke, 503 NHL ali IPC nedosegljiv,
500 nepričakovana lokalna napaka. `error.source` loči `nhl`, `ipc` in `api`.
Stara stran `/goalie-analytics` preusmeri na `/goalie-comparison`; stari demo API
ni več na voljo.

## Cache, omejitve in odpovedi

Adapter ima največ 256 cached odgovorov, TTL 5 minut in združevanje sočasnih
zahtev za isti URL. Cache ključ vključuje igralca, sezono, gameType/paginacijo.
`refreshedAt` pomeni čas dejanskega uspešnega NHL prejema; cache hit ga ne spremeni.
Vsak vir ima `cacheHit` in `stale`. Vir se osveži po TTL. Ob prehodnem izpadu je
dovoljen samo pravi prej validirani NHL podatek, star največ 24 ur, označen kot
stale. Ob hladnem izpadu ali spremembi sheme ni izmišljenega nadomestila.

NHL fetch ima timeout 8 s in največ eno ponovitev s 250 ms zamikom.
IPC ohrani timeout povezovanja 1000 ms, timeout odgovora 3000 ms, največ tri
ponovitve po začetnem poskusu, zamike 500/1000/2000 ms ter ENOENT,
ECONNREFUSED, ECONNRESET, EPIPE in timeout. Neveljaven odgovor se ne ponavlja.
Brskalniška zahteva ima 45 s mejo, odhod s strani prekine njeno čakanje.
Statistika nima stranskih učinkov, zato so ponovitve varne.

UI prikazuje Connecting, Processing request, Connected ali Disconnected.
PING se ponovi vsakih 20 s izven analize; čas zadnjega preverjanja je viden.
Connected pomeni zadnje uspešno preverjanje, ne stalne odprte povezave.
NHL napaka ne spremeni statusa delujoče cevi v Disconnected. IPC napaka ima
svoje sporočilo in Retry. Zadnja uspešna primerjava ostane označena, če se
izbira spremeni ali nova zahteva odpove. Navigacija ostane uporabna.

## Zagon in demonstracija profesorju

```bash
npm install
npm run dev:all
```

Odpri `http://localhost:5173/goalie-comparison`. Node mora biti združljiv s
projektom; API ključ ni potreben. V PowerShell s prepovedanimi `.ps1` uporabi
`npm.cmd` namesto `npm`.

Za neodvisno ustavljanje workerja uporabi tri terminale:

```bash
# A: lokalni HTTP API in obstoječi gRPC (8080)
npm run grpc:server
# B: Vite frontend (5173)
npm run dev
# C: samo Statistics Worker
npm run ipc:server
```

1. Odpri primerjavo. Pokaži dinamičen seznam, iskanje po imenu, fotografiji in
   aktualno sezono. Izberi dva vratarja, redni del in celotno sezono.
2. Klikni **Compare goalies**. Pokaži SV%, GAA, odločitve, odklon, razlike,
   najboljši/slabši nastop, časovni graf in tabelo uporabljenih tekem.
3. Izberi zadnjih 5/10/20 tekem. Pokaži dejansko število uporabljenih nastopov.
4. Ponovi primerjavo: v Sources se vidi NHL cache in nespremenjen čas osvežitve.
5. Izberi prejšnjo sezono in Playoffs. Seznam se pridobi za to kombinacijo.
   Če ni nastopov, aplikacija jasno pokaže prazno stanje, ne lažnih rezultatov.
6. Primerjaj requestId/PID v UI z dnevnikom workerja v C. API ob zagonu izpiše
   svoj drug PID. Izračun in transport sta tako preverljiva.
7. Ustavi samo C s Ctrl+C in klikni Compare goalies. Med asinhronim čakanjem
   lahko uporabljaš navigacijo. Napaka pove »Statistics Worker / Named Pipe«.
8. Ponovno zaženi C in klikni Retry. UI in API se ne zaganjata ponovno.
9. Za NHL napako začasno izklopi omrežje in izberi še nepredpomnjeno sezono
   ali ponovno zaženi API (prazen cache). Napaka pove »NHL data/API«, status
   cevi pa ostane neodvisen. Po vrnitvi omrežja klikni Retry NHL data.
10. `npm run test:ipc` avtomatizira tudi fragmentacijo JSON, predčasen konec,
    timeout in zakasnjen zagon. `npm run smoke:goalies` preveri celotno pot
    z živim NHL virom in ločenim workerjem.

Za prikaz zakasnjenega zagona worker vnaprej prevedi z `npm run build:grpc`,
sproži zahtevo ob ugasnjenem workerju in med ponovitvami zaženi
`node .grpc-dist/server/ipc/worker.js`.

## Preverjanje in rezultati

Avtomatizirani testi pokrivajo formule, manjkajoče/negativne vrednosti,
NHL paginacijo, cache in stale, TOI, identiteto odgovorov, realne zajete
game-log primere, UI iskanje/filtre/napake/Retry in dejanski ločen proces s cevjo.
V običajnem testnem naboru ni odvisnosti od interneta.

Živi smoke 30. 11. 2026 je pridobil **79 vratarjev** za 2026/27; primerjal je
Adina Hilla (14 nastopov) in Akiro Schmida (12). Worker je izračunal Hillov
SV% 89,97050147492625 in GAA 2,5620630468455645 ter Schmidov SV% 88,66666666666667.
Zadnjih 5/10/20 in celotna sezona, cache hit ter ustavitev in ponovni zagon
workerja so uspeli. To so izmerjeni rezultati tega preverjanja, ne konstantni
podatki aplikacije.
Živi test je preveril tudi končnico 2025/26 s primerjavo Alexa Lyona in Andreja
Vasilevskega; oba game-loga sta bila obdelana v dejanskem ločenem workerju.

Puppeteer z dejanskim NHL virom: PASS za oba portreta, tabelo in grafa,
filter zadnjih pet, resnični izklop workerja, Retry brez osvežitve ter mobilni
prikaz 390 px brez vodoravnega preliva strani. Ni bilo brskalniških runtime napak.

Končni rezultati na Windows, Node v24.18.0:

| Ukaz / preverjanje | Rezultat |
| --- | --- |
| `npm.cmd run typecheck` | PASS |
| `npm.cmd run lint` | PASS |
| `npm.cmd run test:ipc` | PASS: 37 testov v 4 datotekah |
| `npm.cmd test` | PASS: 74 testov v 11 datotekah, tudi vse prejšnje naloge |
| `npm.cmd run build` | PASS: strežniški TypeScript in Vite build |
| `npm.cmd run smoke:goalies` | PASS: živi NHL, vse dolžine obdobij, končnica, cache, izklop in ponovni zagon workerja |
| Pravi brskalnik (Puppeteer) | PASS: fotografiji, grafi, filtri, izklop/Retry, 390px in brez runtime napak |

Vite še izpiše opozorilo o paketu JavaScript nad 500 kB; build uspe.

## Datoteke in omejitve

NHL adapter: `server/nhl/goalies.ts`. IPC: `server/ipc/{contracts,analytics,api,
client,config,protocol,worker}.ts`. UI: `src/features/goalies/api.ts`,
`src/pages/GoalieComparisonPage.tsx`, navigacija in obstoječi CSS.
Live smoke: `scripts/goalieSmoke.mjs`. Testi in fixtures so samo v `test/`.

Cache je v pomnilniku in izgine ob ponovnem zagonu API. Zunanja NHL shema ali
dostopnost se lahko spremenita; napake so prikazane, ne prikrite. API in worker
morata biti na istem računalniku oziroma deliti IPC okolje. Vite pričakuje API
na 8080. Ločeni oddaljeni gostovanji si cevi samodejno ne delita.
Windows je dejansko preverjen; Unix implementacija v tem okolju ni bila zagnana.
Po prisilnem sesutju na Unix lahko ostane socket datoteka; pred ročno odstranitvijo
preveri, da noben worker več ne teče. Aktivne poti implementacija ne briše.
Po spremembah TS kode je potreben ponovni zagon strežniških skript.
