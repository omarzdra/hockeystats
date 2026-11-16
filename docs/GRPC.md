# Naloga 5 — gRPC

HockeyStats vsebuje en `HockeyStatsService` s tremi unary RPC metodami in eno
server-streaming metodo. React uporablja generirani, tipizirani odjemalec in
`createGrpcWebTransport`; komunikacija med brskalnikom in Node strežnikom je
gRPC-Web z binarnimi Protocol Buffer sporočili, ne REST.

## Arhitektura

```text
React
  |
  | gRPC-Web + Protocol Buffers
  v
HockeyStats RPC Server (Node + ConnectRPC)
  |
  | HTTPS + JSON
  v
NHL Web API
```

V lokalnem razvoju React pošlje zahteve na same-origin pot `/grpc`, Vite pa jih
posreduje na `http://localhost:8080`. Zato Envoy proxy ni potreben. Node adapter
podpira gRPC-Web, gRPC in Connect; ta demonstracija v brskalniku namenoma
uporablja gRPC-Web transport.

## Protocol Buffers

Shema je v [`../proto/hockeystats.proto`](../proto/hockeystats.proto), generirana
TypeScript koda pa v `src/grpc/generated/`. Glavna sporočila so:

- `Team`: okrajšava, ime in URL logotipa;
- `Game`: 64-bitni ID, datum, ekipi, opcijska rezultata in stanje tekme;
- `GamesByDateRequest` ter `GameDetailsRequest`: uporabniški vhod;
- `TeamsResponse` ter `GamesResponse`: ponovljeni protobuf elementi.

Rezultata sta `optional int32`, ker načrtovana tekma nima rezultata. Strežnik
manjkajoče vrednosti ohrani kot nedostopne in ne izmisli rezultata `0–0`.

## RPC metode

| Metoda | Vrsta | Namen |
| --- | --- | --- |
| `GetTeams` | unary | Vrne trenutne NHL ekipe iz standings vira. |
| `GetGamesByDate` | unary | Vrne vse tekme za veljaven datum `YYYY-MM-DD`. |
| `GetGameDetails` | unary | Vrne boxscore povzetek izbrane tekme ali RPC `NOT_FOUND`. |
| `StreamGamesByDate` | server streaming | Vsako tekmo vrne kot ločeno sporočilo z demonstracijskim zamikom. |

Unary klic ima en request in en response. Server-streaming klic ima en request,
strežnik pa pošlje nič ali več ločenih `Game` sporočil. React uporablja
`for await ... of`, zato se elementi izrišejo ob prejemu in ne šele po koncu
toka. Prekinitev klienta prek `AbortController` prekine tudi strežniški kontekst.

## Namestitev in zagon

Zahtevan je podprt Node.js LTS.

```bash
npm install
npm run proto:generate
npm run dev:all
```

`dev:all` hkrati zažene:

- frontend: `http://localhost:5173/grpc-demo`;
- RPC server: `http://localhost:8080/grpc`.

Procesa je mogoče zagnati tudi ločeno:

```bash
npm run grpc:server
npm run dev
```

Port določa `GRPC_PORT` (privzeto `8080`), zamik toka pa
`GRPC_STREAM_DELAY_MS` (privzeto `300`). `NHL_BASE_URL` je konfiguriran
strežniško; uporabniški vnos nikoli ne določa gostitelja zunanjega vira.

Po spremembi `.proto` datoteke zaženi `npm run proto:generate`. Generirane kode
ne urejaj ročno. Shemo dodatno preveri `npm run proto:lint`.

## Demonstracija

1. Odpri `http://localhost:5173/grpc-demo`.
2. Klikni **Load teams via gRPC**.
3. Izberi datum in klikni **Load games via gRPC**.
4. Klikni tekmo za unary `GetGameDetails`.
5. Klikni **Stream games via gRPC** in opazuj, kako se igre pojavljajo ena za
   drugo ob statusu `Streaming…`; konec pokaže `Stream completed`.
6. Za napako poskusi z nedosegljivim RPC strežnikom; UI prikaže razumljivo
   sporočilo in se ne sesuje.

Testi uporabljajo lokalni mock NHL odziv in ne potrebujejo interneta. Preverijo
mapping, oba podatkovna unary klica, prazen rezultat, neveljaven vhod,
spremenjeno upstream shemo in več sporočil v dejanskem gRPC-Web toku.
