# Logs und Fehlerbehandlung

Backend (`backend/logger.mjs`) und Frontend (`src/logger.ts`) benutzen denselben
Aufbau: sechs Log-Level, ein Modul-/Klassenname pro Logger, dieselbe Schwärzung
von Geheimnissen und E-Mail-Adressen. Beide schreiben nur lokal bzw. in die
Browser-Konsole — keine der beiden Seiten schickt Logs über das Netzwerk.

## Level

`trace` < `debug` < `info` < `warn` < `error` < `fatal`. Ein Logger schreibt nur,
wenn sein Level mindestens dem eingestellten Schwellwert entspricht.

- **Backend:** `LOG_LEVEL` in `.env.local` oder als Lambda-Umgebungsvariable.
  Standard: `debug` lokal, `info` in Produktion (`NODE_ENV=production`). Eine
  Änderung in Lambda braucht kein Redeployment, nur ein Update der
  Umgebungsvariable.
- **Frontend:** fest auf `debug` im Dev-Server (`import.meta.env.DEV`), sonst
  `warn`. Nicht über eine Umgebungsvariable einstellbar, weil der Build dafür
  nicht neu kompiliert werden soll.

## Wo Logs landen

| | Terminal / Browser-Konsole | Datei | CloudWatch |
|---|---|---|---|
| Backend lokal | lesbares Format, farbig im TTY | `.data/logs/ssc-JJJJ-MM-TT.log` | — |
| Backend in Lambda | — (stdout/stderr) | nie (schreibgeschütztes Dateisystem) | ja, als eine JSON-Zeile pro Eintrag |
| Frontend | `console.debug/info/warn/error` | — | — |

Lokale Logdateien werden täglich gewechselt und nach `SSC_LOG_RETENTION_DAYS`
(Standard 14) aufgeräumt, automatisch beim nächsten Start.

## Eine Anfrage nachverfolgen

Jede `/api`-Antwort trägt den Header `X-Request-Id`. Dieselbe ID erscheint:

- in jeder Log-Zeile, die während dieser Anfrage geschrieben wird (Terminal oder
  CloudWatch, Feld `requestId`),
- im Fehlerobjekt, das der Browser zurückbekommt (`{ "error": "...", "requestId": "..." }`),
- in der zugehörigen Zeile von `public.audit_events.request_id`, falls die
  Anfrage eine Änderung ausgelöst hat.

In Lambda ist das dieselbe ID, die API Gateway vergibt — identisch mit dem
Header `apigw-requestid`, den der Browser in den Entwicklertools sieht, und mit
`$context.requestId` im API-Gateway-Zugriffslog. `context.awsRequestId` (die
CloudWatch-`REPORT`-Zeile) wird einmal pro Aufruf zusätzlich als
`lambdaRequestId` geloggt, falls die beiden IDs verglichen werden müssen.

Zwei Sonderfälle nutzen bewusst eine andere ID als `request_id` in
`audit_events`: ein eingereichtes Release (`release.requested`, mit `approval: automatic`)
und ein gestarteter Build tragen dort die Release-ID, nicht die Request-ID. Das
ist Absicht — es gruppiert alle Ereignisse eines Release, unabhängig davon, von
welcher Anfrage sie ausgelöst wurden.

## Im Browser debuggen

In der Konsole liegt der aktuelle Build ein kleines Fenster-Objekt offen, das die
letzten 200 Log-Zeilen hält, unabhängig vom aktuellen Konsolen-Schwellwert:

```js
window.sscLogs()          // alle 200 zuletzt gepufferten Einträge
window.sscLogs('warn')    // nur warn und schwerwiegender
window.sscLogs.clear()    // Puffer leeren
```

## Was nie geloggt wird

Passwort, Session-Cookie, CSRF-Token, SRP-Schlüssel/-Signatur, Cognito-Tokens,
`DATABASE_URL` und ähnliche Verbindungsstrings werden nie an ein Logfeld
übergeben. Zusätzlich schwärzt `redact()` jedes Feld, dessen Name eines dieser
Wörter enthält (`password`, `secret`, `token`, `authorization`, `cookie`,
`credential`, `srp`, `session`, `databaseurl`, `connectionstring`), sowie jeden
Feldwert, der wie eine E-Mail-Adresse aussieht (`h***@gmail.com`). Das gilt als
letzte Absicherung — neuer Code sollte trotzdem nie absichtlich ein Geheimnis in
ein Logfeld schreiben.

Eine SQL-Fehlermeldung mit `.detail` (z. B. der genaue Wert, der eine
Unique-Constraint verletzt hat) wird absichtlich **nicht** geloggt, auch nicht
bei `error`-Level — nur `name`, `message`, `code` und `stack`.

## Wie ein Fehler entsteht und geloggt wird

Jede Route wirft `fail(status, message)` (`backend/errors.mjs`) für einen
erwarteten Fehler (ungültige Eingabe, keine Berechtigung, …). Die drei
Error-Middlewares (`backend/app.mjs`, `backend/mcpRoutes.mjs`,
`backend/localAppGateway.mjs`) unterscheiden danach:

- **Erwartet** (ein bekannter Cognito-Fehler oder ein eigener 4xx-Status):
  `debug`-Zeile, feste Antwort an den Client.
- **Unerwartet** (Datenbankfehler, fehlende AWS-Rechte, ein Programmfehler):
  `error`-Zeile mit vollem Stacktrace, Client bekommt trotzdem nur
  `{"error":"The service is temporarily unavailable. Please try again.","requestId":"..."}`
  — nie die SDK- oder Datenbankmeldung selbst.

Damit ist ein 503 ohne Codeänderung diagnostizierbar: Die `requestId` aus der
Antwort im CloudWatch-Log suchen, die zugehörige `unexpected request failure`-
Zeile zeigt Fehlername, -code und Stacktrace.
