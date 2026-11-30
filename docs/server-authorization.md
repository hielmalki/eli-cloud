> Aktueller Stand: Migration `002_project_permissions` ist angewendet. Das aktive Modell verwendet Projekte und persönliche Freigaben; alte Workspace-Tabellen sind ausschließlich Archiv. Maßgeblich sind [Berechtigungsmatrix](permissions.md) und Abschnitt 3.7. Ältere Abschnitte dokumentieren den bisherigen Implementierungsweg und enthalten überholte Team-Regeln.

## 3.1 Serverseitige Anmeldung, Berechtigungen und Datenbank — zum Nachlesen

Stand: 1. November 2026. Die folgenden Dateien liegen im Projekt `small-software-cloud`. Suche im Editor nach dem Dateinamen und der angegebenen Funktion. Die Beispiele beziehen sich auf das implementierte Backend.

### Zwei unterschiedliche Fragen

**Authentifizierung:** Wer bist du? Cognito prüft Passwort und MFA. Unser Backend überprüft anschließend die signierten Tokens.

**Autorisierung:** Was darfst du jetzt tun? Unser Backend liest dafür den aktuellen Nutzerstatus, Rollen und Freigaben aus PostgreSQL. Ein erfolgreicher Login macht niemanden automatisch zum Plattform-Admin.

Der Ablauf ist: Browser → Session prüfen → Nutzer in PostgreSQL finden → aktuelle Rechte prüfen → Aktion ausführen → Antwort senden.

### Wo finde ich was im Code?

| Datei / Funktion | Aufgabe in einfachen Worten |
| --- | --- |
| `backend/index.mjs` | Startet Datenbankverbindungen, prüft die Schema-Version und startet den HTTP-Server. |
| `backend/config.mjs` / `loadConfig` | Liest Cognito-, Cookie- und Servereinstellungen. |
| `backend/database.mjs` / `createDatabase` | Verbindet das Backend über den Treiber `pg` mit PostgreSQL. |
| `backend/database.mjs` / `transaction` | Führt zusammengehörige Datenbankaktionen vollständig oder gar nicht aus. |
| `backend/cognito.mjs` | Spricht mit Cognito und verifiziert die erhaltenen Tokens. |
| `backend/app.mjs` / `finish` | Erst nach erfolgreicher Anmeldung: Plattformkonto sicherstellen und Session speichern. |
| `backend/app.mjs` / API-Middleware | Prüft Ablauf, Origin und CSRF-Schutz. |
| `backend/sessionStore.mjs` | Speichert Sessions lokal in SQLite. |
| `backend/authorization.mjs` | Kleine, lesbare Regeln: aktiver Nutzer, Plattform-Admin, App-Zugriff, Freigabenverwaltung. |
| `backend/platform.mjs` / `ensureUser`, `actor` | Ordnet die verifizierte Cognito-Identität einem Plattformkonto zu und prüft dessen aktuellen Status. |
| `backend/platform.mjs` / `context` | Liest Team, Projekt, Mitgliedschaft und persönliche Freigabe zusammen. |
| `backend/platform.mjs` / `installPlatformRoutes` | Verbindet die HTTP-Adressen mit den geschützten Aktionen. |
| `backend/platform.mjs` / `audit` | Schreibt eine erlaubte, begrenzte Beschreibung der Änderung ins Audit. |
| `scripts/grant-platform-admin.mjs` | Bewusste lokale Ernennung eines bestehenden Nutzers zum Plattform-Admin. |

### Die Verbindung zu PostgreSQL

Die lokale Datei `.env.local` enthält `DATABASE_URL`. Diese Adresse beschreibt Host, Port, Datenbank, Datenbanknutzer und dessen Passwort. Sie bleibt auf dem Rechner und gehört nicht in Git, Notion oder den Browser.

`createDatabase` baut einen **Verbindungspool** auf: bis zu fünf wiederverwendbare Verbindungen. So wird nicht für jede Anfrage eine neue Verbindung aufgebaut. Der Verbindungsaufbau darf höchstens fünf Sekunden dauern; einzelne SQL-Anweisungen höchstens zehn Sekunden. Unbenutzte Verbindungen werden nach 30 Sekunden geschlossen.

Lokal verbinden wir uns mit `127.0.0.1:5432`, Datenbank `small_software_cloud_dev`, Datenbankrolle `ssc_dev`. Der Programmeinstieg verlangt eine erreichbare Datenbank mit Migration `001_platform`. Fehlt sie, startet das reguläre Backend nicht ohne Rechteprüfung weiter.

Für Produktion verlangt die Konfiguration einen entfernten Host und `sslmode=verify-full`: Die TLS-Verbindung muss das Serverzertifikat prüfen. Ein eingeschränkter Produktions-Datenbanknutzer und das konkrete Hosting müssen noch eingerichtet werden. Der lokale `ssc_dev` ist derzeit auch Tabellenbesitzer.

**Wichtig:** Der PostgreSQL-Nutzer `ssc_dev` ist das technische Konto des Backends. Das ist etwas anderes als die Plattformnutzer in der Tabelle `users`.

### Was passiert beim Login?

1. Der Browser sendet die Anmeldung an unser Backend.
2. Cognito prüft das Passwort und verlangt gegebenenfalls MFA.
3. Das Backend verifiziert Signatur, Aussteller, Client, Token-Typ, Ablauf und zusammenpassende Nutzer-IDs.
4. `ensureUser` sucht das Plattformkonto über **Cognito-Aussteller + sub**. Fehlt es, wird ein Konto mit der Standardrolle `user` angelegt. Bestehende Rollen und Sperren bleiben erhalten. E-Mail wird nicht als Identitätsschlüssel verwendet.
5. Bei `status = suspended` wird der Login abgewiesen. Erst danach wird eine angemeldete Session gespeichert.
6. Der Browser erhält ein HttpOnly-Cookie. Er bekommt keine Cognito-Tokens zurück.

Bei einer bereits vorhandenen, gültigen Session kann `/api/auth/session` ein noch fehlendes Plattformkonto ebenfalls anlegen. Das erleichtert den Übergang vom bisherigen Auth-Backend. Ein solches Konto wird ebenfalls nur `user`.

Die Session enthält die verifizierte Identität. Die **Berechtigungen werden nicht aus einer im Browser oder in der Session zwischengespeicherten Rolle übernommen**. Jede geschützte Plattformaktion liest sie erneut aus PostgreSQL.

`/api/me` behält das bisherige Identitätsformat: dessen `user.id` ist der Cognito-sub. `/api/platform/me` liefert dagegen die interne `users.id` aus PostgreSQL sowie `platformRole` und `status`. Diese beiden IDs dürfen nicht verwechselt werden.

### Beispiel: Du möchtest als Plattform-Admin alle Apps sehen

Der Browser fragt `GET /api/admin/projects` an. `actor` liest dein aktuelles Plattformkonto. `requirePlatformAdmin` verlangt einen aktiven Nutzer mit `platform_role = platform_admin`.

Die Antwort enthält nur Projekt-ID, Team-ID sowie Zugriffs- und Laufzeitzustände. Namen, Beschreibungen, App-Inhalte, Quellcode, Secrets und Logs werden über diesen Endpunkt nicht geliefert. Verbrauchsdaten sind noch nicht implementiert.

Die Liste enthält höchstens 50 Einträge und bei Bedarf `nextCursor`. Mit `?after=<nextCursor>` wird die nächste Seite angefordert.

### Beispiel: Du möchtest eine App öffnen

`GET /api/projects/:id/access` prüft gleichzeitig:

- Ist der Nutzer aktiv?
- Ist das Team aktiv?
- Ist der Projektzugang `enabled`?
- Gibt es für genau diesen Nutzer und diese App eine Freigabe ohne Widerruf?

Auch ein Plattform-Admin braucht diese persönliche Freigabe. Teammitgliedschaft oder Projektbesitz allein ersetzen sie nicht. Ein späterer Projekt-Erstellungsendpunkt muss dem Ersteller die vorgesehene Freigabe explizit geben.

Dieser Endpunkt liefert derzeit nur das Prüfergebnis. Er erstellt keinen dauerhaften Zugangstoken und öffnet keine Lambda-App. Der spätere App-Zugang muss dieselben aktuellen Regeln für jede App-Anfrage durchsetzen; ein altes `allowed: true` darf nicht wiederverwendet werden.

### Sperren, Freigaben entziehen und Audit

Ein Plattform-Admin darf Nutzer und Teams sperren oder entsperren. Eine Statusänderung am eigenen Konto wird über den Admin-Endpunkt abgewiesen, damit man sich darüber nicht selbst aussperrt.

Ein aktiver Projektbesitzer, Teambesitzer oder Team-Admin darf im eigenen aktiven Team persönliche Freigaben eines zugänglichen Projekts widerrufen. Die Plattform-Admin-Rolle allein erlaubt diese Aktion nicht. Freigaben für registrierte Nutzer sind inzwischen implementiert (Abschnitt 3.3). Eine Selbstfreigabe allein aufgrund der Team-Admin-Rolle ist dabei ausgeschlossen.

Beispiel: Lena entzieht Max den App-Zugriff. In derselben **Transaktion** werden `revoked_at`, `revoked_by_user_id` und ein Audit-Eintrag gespeichert. Wenn der Audit-Eintrag fehlschlägt, wird auch der Entzug zurückgerollt. Eine erneute Widerrufsanfrage ist unschädlich und erzeugt keinen zweiten Änderungs-Audit-Eintrag.

Die Transaktionen verwenden `SERIALIZABLE`: PostgreSQL verhindert widersprüchliche Ergebnisse bei gleichzeitigen Änderungen. Bei einem Deadlock oder Serialisierungskonflikt versucht das Backend die gesamte Datenbankaktion bis zu dreimal. Externe AWS-Aufrufe finden nicht innerhalb dieses Wiederholungsmechanismus statt.

Es gibt keinen Berechtigungscache. Nach einer bestätigten Sperre oder einem Entzug scheitert die nächste neu beginnende betroffene Prüfung. Bereits autorisierte Anfragen können noch fertig werden. Ein gesperrter Nutzer darf sich weiterhin abmelden.

### Eine missbräuchliche App stoppen

`POST /api/admin/projects/:id/stop` benötigt zusätzlich einen `Idempotency-Key` im Header. Das ist eine eindeutige Kennung des Auftrags. Wiederholt derselbe Admin denselben Auftrag für dasselbe Projekt, erhält er denselben bestehenden Auftrag zurück.

Gemeinsam gespeichert werden: `access_status = blocked`, `desired_runtime_state = stopped`, ein Auftrag in `project_operations` und ein Audit-Ereignis. `observed_runtime_state` wird dadurch nicht künstlich auf `stopped` gesetzt.

Die Antwort lautet zunächst `status: pending`. **Der AWS-Worker ist noch nicht implementiert.** Der Endpoint dokumentiert und sperrt den Auftrag auf Plattformebene; er behauptet keinen bereits ausgeführten AWS-Stopp.

### Warum kann der Browser die Rechte nicht einfach ändern?

- Die Identität stammt aus der serverseitigen Session. Ein mitgesendetes Feld `platform_role` macht einen Nutzer nicht zum Admin.
- SQL-Werte werden als Parameter `$1`, `$2` usw. übergeben. Nutzereingaben werden nicht als SQL-Befehle zusammengesetzt.
- Schreibaktionen verlangen die richtige `Origin`, einen zur Session gehörenden CSRF-Token und JSON. Das schützt vor fremden Webseiten, die Aktionen mit deinem Cookie auslösen möchten.
- Datenbankfehler und interne Details werden nicht an den Browser weitergegeben. Bei Datenbankausfall wird kein Zugriff gewährt.

### Vorhandene API-Endpunkte

| Methode und Pfad | Zweck / erforderliche Berechtigung |
| --- | --- |
| `GET /api/platform/me` | Aktives eigenes Plattformkonto lesen. |
| `GET /api/admin/users` | Nutzerübersicht; aktiver Plattform-Admin. |
| `GET /api/admin/workspaces` | Teamübersicht; aktiver Plattform-Admin. |
| `GET /api/admin/projects` | Begrenzte Betriebsmetadaten; aktiver Plattform-Admin. |
| `PATCH /api/admin/users/:id/status` | Nutzerstatus setzen; Plattform-Admin, eigenes Konto ausgeschlossen. JSON: `{"status":"suspended"}` oder `{"status":"active"}`. |
| `PATCH /api/admin/workspaces/:id/status` | Teamstatus setzen; Plattform-Admin. Gleiches JSON-Format. |
| `GET /api/projects/:id/access` | Aktuelle persönliche App-Zugriffsprüfung. |
| `POST /api/projects/:id/grants/:userId/revoke` | Freigabe widerrufen; berechtigter Verwalter im betroffenen Team. JSON: `{}`. |
| `POST /api/admin/projects/:id/stop` | App sperren und Stopp-Auftrag anlegen; Plattform-Admin. JSON: `{}` plus `Idempotency-Key`. |

`401`: Anmeldung fehlt oder ist abgelaufen. `403`: keine Berechtigung oder fehlerhafter CSRF/Origin-Nachweis. `400`: ungültige Eingabe. `409`: Aktion kollidiert mit einer Regel. `503`: Dienst vorübergehend nicht verfügbar. Geschützte Antworten sind mit `no-store` versehen.

### Wie wird das erste Admin-Konto ernannt?

Nach dem ersten erfolgreichen Login existiert ein normaler Datensatz in `users`. Seine interne UUID kann in pgAdmin abgelesen werden. Ein Betreiber mit Zugriff auf die Backend-Datenbank kann dann bewusst ausführen:

```sh
node --env-file=.env.local scripts/grant-platform-admin.mjs <interne-users-id>
```

Der Befehl akzeptiert nur ein vorhandenes aktives Konto und schreibt Rolle und Audit gemeinsam. Es gibt keinen öffentlichen Rollenänderungs-Endpunkt, keine automatische Ernennung nach E-Mail und keinen „erster Nutzer wird Admin“-Mechanismus. Dieser Befehl wurde bei der Implementierung nicht gegen dein echtes Konto ausgeführt.

### So prüfst du die Implementierung

```sh
npm run test:auth
npm run test:authorization
```

Die erste Testsuite prüft Login-/Session-Verhalten und die kleinen Berechtigungsregeln. Die zweite verwendet echtes lokales PostgreSQL in einem separaten temporären Schema sowie HTTP-Anfragen mit Test-Sessions. Sie prüft insbesondere Admin ohne App-Freigabe, Rollenänderung trotz bestehender Session, Sperren, Entzug, CSRF, Audit-Rollback und wiederholte Stopp-Aufträge. Das Testschema wird anschließend entfernt. Cognito wird in den HTTP-Tests durch eine Testidentität ersetzt; das ist kein Produktions-Login-Bypass.

### Was als Nächstes noch fehlt

Die Listenansichten sind inzwischen angebunden (Abschnitt 3.2). Projekt-/Team-Erstellung, Freigabeerteilung, der tatsächliche Kundenapp-Zugang und der AWS-Worker sind weitere Schritte. Sessions liegen weiterhin lokal in SQLite; für mehrere Backend-Instanzen brauchen wir einen gemeinsamen Session-Speicher. Die hier beschriebenen Rechteprüfungen und Schreibaktionen sind bereits serverseitig implementiert und getestet.

## 3.2 Echte Daten in der Oberfläche — 2. November 2026

Die Routen `/projects`, `/team` und `/account` verwenden jetzt `src/pages/platform/LivePlatform.tsx`. Sie zeigen keine Demo-Projekte oder erfundenen Teammitglieder mehr. Ein neues Konto ohne Teams und Projekte sieht deshalb leere Listen. Das ist ein korrektes Ergebnis und kein Datenverlust.

Beim Öffnen einer Seite lädt die UI `/api/platform/me` für das Plattformkonto und `/api/platform/overview` für die persönlichen Teams und Projekte. `Platform.overview` in `backend/platform.mjs` liest diese Daten aus PostgreSQL innerhalb einer autorisierten Transaktion. Sichtbar sind eigene aktive Teammitgliedschaften und Projekte mit persönlicher Freigabe oder einer passenden Verwaltungsrolle im Team. Ein Plattform-Admin erhält dadurch keine fremden persönlichen Projekte.

Für Plattform-Admins erscheint ein Link „Open platform administration“. Die Route `/admin` bietet Nutzer, Teams und begrenzte App-Betriebsmetadaten. Die Listen kommen aus den bestehenden `/api/admin/...`-Endpunkten. Sperren und Reaktivieren verlangen eine Bestätigung und verwenden die geschützten Status-APIs. Schreibanfragen holen vorher den aktuellen CSRF-Token über die bestehende Session. Die Rolle in der Oberfläche dient nur der Anzeige; der Server entscheidet weiterhin bei jeder Anfrage.

„Block and request stop“ sperrt den Zugang und legt den beschriebenen Auftrag an. Die UI weist darauf hin, dass die Ausführung noch aussteht. Es wird keine fremde App geöffnet. Der eigene Account kann dort nicht gesperrt werden. Listen mit mehr als 50 Admin-Einträgen erhalten „Load more“.

Nicht vorhandene Erstellungs- und Detailabläufe führen derzeit zu einer ehrlichen Hinweisseite. Es gibt keine erfolgreichen Demo-Einladungen, Rollenänderungen oder Projekt-Erstellungen mehr auf den produktiven Routen. „Check app access“ prüft das aktuelle Recht, ist aber weiterhin kein Einstieg in eine gehostete Kundenapp.

Bei Fehlern erscheinen eine Fehlermeldung und „Retry“. Ein verweigerter Admin-Aufruf zeigt keine zuvor geladenen Admin-Listen. Beim Wechsel der Ansicht werden alte Daten verworfen.

Prüfung: `npm run test:authorization` enthält zusätzlich Sichtbarkeitstests für die persönlichen Listen. `npx playwright test e2e/platform.spec.ts` prüft leere Daten, eine Admin-Statusänderung inklusive CSRF und verweigerten Admin-Zugriff mit isolierten Testantworten. Die älteren Demo-UI-Spezifikationen beschreiben noch den bisherigen Prototyp und sind kein Nachweis der neuen Ansichten.

## 3.3 Registrierte Nutzer für ein Projekt freigeben

Auf „Projects“ erscheint für berechtigte Projektverwalter „Share“. Im Dialog wird die E-Mail eines bereits registrierten Plattformkontos eingegeben. Nach „Grant access“ erscheint das Projekt in dessen persönlicher Liste. Es wird keine E-Mail versendet, kein Cognito-Konto und keine Teammitgliedschaft angelegt.

Die UI steht in `src/pages/platform/LivePlatform.tsx`, Funktion `ShareProject`. Sie sendet mit dem aktuellen CSRF-Token `POST /api/projects/:id/grants` und JSON `{"email":"member@example.com"}`. `can_share` aus der persönlichen Übersicht steuert nur die Anzeige des Buttons; die tatsächliche Berechtigung wird im Backend erneut geprüft.

`Platform.grant` in `backend/platform.mjs` verlangt einen aktiven Nutzer, aktives Team, freigegebenen Projektzugang und die passende Projekt-/Team-Verwaltungsrolle. Ein Plattform-Admin allein darf nicht teilen. Ein Team-Admin darf sich nicht allein durch seine Teamrolle selbst Inhaltszugriff erteilen; Projekt- und Teambesitz werden gesondert berücksichtigt.

Erst nach dieser Rechteprüfung wird die E-Mail ohne Beachtung der Groß-/Kleinschreibung in `users` gesucht. Kein Treffer ergibt 404, mehrere passende Konten ergeben 409, ein gesperrtes Zielkonto ebenfalls 409. Die Zuordnung der Anmeldung bleibt weiterhin issuer + sub; E-Mail dient hier ausschließlich zur Auswahl eines bereits registrierten Empfängers.

Die Transaktion legt `project_grants` an oder aktiviert einen widerrufenen Eintrag erneut. Dabei werden Erteilungszeit und erteilende Person aktualisiert und die beiden Widerrufsfelder geleert. Ein bereits aktiver Eintrag wird nicht verändert und erzeugt keinen doppelten Audit-Eintrag. Eine neue oder erneuerte Freigabe wird zusammen mit `project.access_granted` im Audit gespeichert. Scheitert das Audit, bleibt auch die Freigabe unverändert.

Geprüft mit echten PostgreSQL-Transaktionen: unerlaubtes Teilen, unbekannte/gesperrte Empfänger, erneute Freigabe, doppelte Anfrage, Audit-Rollback und Team-Admin-Selbstfreigabe. Der Browser-Test prüft Dialogfokus, unbekannte E-Mail, CSRF und erfolgreichen Abschluss mit isolierten Testantworten. Für einen echten manuellen Test meldet sich anschließend der Member an und lädt „Projects“ neu.

## 3.4 Ursprüngliches Design mit echten Daten wiederhergestellt

Die gelieferten Design-Dateien wurden mit den vorhandenen Styles verglichen: `tokens.css` und `components.css` stimmen überein und bleiben unverändert. Die vereinfachten Projektkarten sind durch die ursprüngliche Tabellenstruktur mit Suche, Besitzfilter, Sortierung, Status, Freigaben und Aktualisierungsdatum ersetzt. Auch bei null Projekten bleibt die vollständige Übersicht mit einem passenden Leerzustand sichtbar. Der Admin-Link ist eine zusätzliche Aktion, kein Ersatz für die Projektübersicht.

Der „Team“-Tab verwendet `CollaboratorOverview` in `src/pages/platform/ProjectViews.tsx`. Er zeigt reale aktive Projektfreigaben, eine Zeile pro Person und Projekt, mit Suche und Projektfilter. Projektbesitzer sehen die Freigaben ihrer Projekte. Andere berechtigte Personen sehen ihre eigene Freigabe und die Besitzerfreigabe, soweit vorhanden; sie erhalten keine allgemeine Nutzerliste. Fremde Projekte und Kontakte werden Plattform-Admins nicht automatisch angezeigt. Entfernen ruft die bestehende geschützte Widerrufs-API für genau die ausgewählte Kombination auf.

`Platform.overview` liefert dafür zusätzlich Projektbesitz, Zeitstempel, aktive Version und die begrenzte Liste `collaborators`. Tabellenanzeige und Freigabeschaltflächen verwenden diese Daten. Die Rechteprüfung im Backend bleibt maßgeblich.

„Create project“ öffnet wieder die frühere Agenten-Anleitung mit Auswahl Claude Code/Codex, kopierbarem Prompt und Statusschritten. `CreateProject.tsx` verwendet keine Demo-Timer und keine erfundenen erfolgreichen Deployments mehr. Solange die echte Erstellungs-/MCP-Anbindung fehlt, bleibt diese Seite ausdrücklich eine Einrichtungsvorbereitung. Bestehende berechtigte Projekte können ihre Anleitung über `ProjectSetup.tsx` mit der echten Projekt-ID öffnen. Eine Projektanlage oder MCP-Verbindung wird damit noch nicht ausgeführt.

Die Produktentscheidung lautet inzwischen: persönliche Projektfreigaben statt Teams als zusätzlichem Berechtigungsobjekt. Der „Team“-Tab bezeichnet die Personen, mit denen Projekte geteilt werden. Die physischen Workspace-Tabellen und bisherigen internen Abhängigkeiten existieren derzeit noch; deren Entfernung benötigt eine eigene Migration und ist nicht Bestandteil der Layout-Wiederherstellung. Die älteren Workspace-Diagramme beschreiben daher den technischen Altbestand, nicht das künftig gewünschte Produktmodell.

Geprüft: PostgreSQL-Integration (einschließlich begrenzter Kontaktsicht), sechs Browser-Tests für leere/befüllte Tabellen, Suchfilter, Teilen, Entfernen, verweigerten Zugriff und Agenten-Anleitung; außerdem Build, Lint und Designprüfung. Die Ansichten wurden zusätzlich mit der bestehenden Admin-Session im Browser geprüft. Es wurden keine Demo-Projekte oder -Nutzer in die Datenbank eingefügt.

## 3.5 Plattform-Admin: alle Projekte sehen, ohne Inhaltszugriff

Im Tab „Projects“ lädt ein Plattform-Admin jetzt `GET /api/admin/projects` statt der persönlichen Projektliste. Normale Nutzer verwenden weiterhin `/api/platform/overview`. Die Admin-Liste enthält Projekt-ID, Name, Aktualisierungszeit, aktive Deployment-ID, Workspace-ID und Betriebs-/Zugriffszustände. Beschreibung, Quellcode, App-Inhalte und Freigabelisten werden nicht geliefert. Die Liste wird mit 50 Einträgen je Seite geladen; „Load more projects“ lädt die nächste Seite.

`ProjectOverview` erhält für die Admin-Liste `adminMode`. Projektnamen sind dort reiner Text statt Links. Die Spalten zeigen „Restricted“ und „Metadata only“; Öffnen, Zugriff prüfen und Teilen werden nicht angeboten. Das gilt auch, wenn ein fehlerhafter Client-Datensatz `can_share` enthalten sollte. Im Backend bleiben die individuellen App-Zugriffs- und Freigaberegeln wirksam: Die Plattformrolle allein berechtigt weiterhin weder zum Öffnen einer fremden App noch zum Ändern ihrer Freigaben. Die zuvor vorgesehene betriebliche Stopp-Funktion in der getrennten Administration bleibt eine eigene Aktion.

Damit ist die Aussage aus Abschnitt 3.1, Projekt-Namen würden über die Admin-Liste nicht geliefert, überholt: Namen sind ausdrücklich freigegebene Projektmetadaten. Die persönliche Übersicht und die globale Metadatenansicht bleiben getrennte API-Antworten.

Geprüft mit PostgreSQL-Integration und sieben Browser-Tests, darunter globale Admin-Anzeige ohne Projektlinks oder Share-/Open-Schaltflächen; Build, Lint und Designprüfung bestanden.

## 3.6 Plattform-Admin: alle Nutzer im Team-Tab

Plattform-Admins sehen unter „Team“ alle registrierten Konten, auch ohne gemeinsame Projekte. `LivePlatform.tsx` lädt `GET /api/admin/users`; diese bestehende API prüft die aktive Admin-Rolle auf dem Server. `PlatformUsersOverview` in `ProjectViews.tsx` zeigt Name/E-Mail, Plattformrolle, Status und Registrierungsdatum. Je Seite werden höchstens 50 Nutzer geladen; „Load more users“ lädt weitere. Die Suche durchsucht bereits geladene Konten.

Die Übersicht ist lesend und vergibt keinen Projektzugriff. Kontoaktionen bleiben in der getrennten Administration. Normale Nutzer sehen weiterhin ihre Projektkontakte über `/api/platform/overview`. Die begrenzte Kontaktsicht in Abschnitt 3.4 gilt damit für normale Nutzer; Admins erhalten ausdrücklich die globale Kontenübersicht.

Geprüft: acht Browser-Tests einschließlich Suche, Nachladen und persönlicher Mitgliederansicht; Build, Lint und Designprüfung bestanden. Der echte Browser zeigt die vier vorhandenen Konten.

### Eigenes Konto im Team-Tab ausblenden

Beide Team-Ansichten filtern die interne ID des angemeldeten Kontos vor Suche, Zähler und Leerzustand heraus. Admins sehen andere registrierte Konten; Owner und Member sehen andere Projektkontakte. Das ist eine Anzeigeregel in `ProjectViews.tsx`: Konten, Projektfreigaben und die separate Administration bleiben unverändert. Die Browser-Tests prüfen Admin, Owner, Member und den Fall, dass nur das eigene Konto vorhanden ist.

## 3.7 Projektmodell nach der Datenbankbereinigung

`projects.owner_user_id` verweist direkt auf `users.id`. Es gibt keine aktive Workspace-Abhängigkeit mehr. Ein Trigger legt bei Projektanlage oder Besitzerwechsel automatisch die Owner-Freigabe an. Ein weiterer Check verhindert, dass diese entzogen wird. Änderungen an Freigaben sperren das betroffene Projekt, damit parallele Besitz-/Freigabeänderungen nicht widersprüchlich werden.

`requireGrantManager` erlaubt nur dem aktiven Owner eines freigegebenen Projekts, Personen hinzuzufügen oder Zugriff zu entziehen. Die Plattformrolle allein und frühere Team-Admin-Rollen reichen nicht. `/api/platform/overview` liefert eigene/freigegebene Projekte und ihre anderen Mitglieder; `/api/projects/:id/access` verlangt weiterhin aktive Freigabe, aktives Konto und `access_status=enabled`. Sperren wirken auch gegen Owner. Die alten Workspace-Admin-Endpunkte und der Teams-Bereich der Administration entfallen.

Die Migration erhält alte Teamdaten als schreibgeschützte `legacy_*`-Tabellen. `audit_events.workspace_id` bleibt nur für historische Ereignisse erhalten; neue Ereignisse setzen diesen Bezug nicht mehr. Auch alte Zuordnungen Projekt → Workspace bleiben als Snapshot erhalten. Sie werden für keine Rechteprüfung gelesen.

Vor der lokalen Umstellung wurde ein privates Backup erstellt. Vier Nutzer, ein Projekt, zwei Freigaben und drei Audit-Ereignisse sind erhalten. Geprüft wurden das leere Schema, eine befüllte Alt-Datenbank, Fremdschlüssel/Owner-Schutz, Rechte/CSRF/Audit-Rollback, 13 Backend-Tests und 11 UI-Tests. Datenmodell: [draw.io und Schema](data-model/README.md). Noch offene Produktfunktionen stehen in [permissions.md](permissions.md).

## 3.8 Plattform-Administration als Tabellen

`AdminOverview.tsx` zeigt unter „Users“ und „Projects“ echte Admin-API-Daten im bestehenden Tabellenstil mit Suche, Statusfilter, Sortierung und Zähler. Suche und Filter gelten für bereits geladene Einträge; weitere Seiten werden weiterhin über „Load more“ geladen. „Apps“ heißt jetzt „Projects“.

`LivePlatform.tsx` führt weiterhin die bisherigen geschützten Aktionen aus: Nutzer sperren/reaktivieren und Projektzugriff sperren mit Stopp-Anforderung. Bestätigung, CSRF, Idempotency-Key, Schutz vor Selbstsperre und Statusrückmeldung bleiben erhalten. Projektzeilen haben keine Links zu App-Inhalten oder Freigabeaktionen. Ein Stopp-Auftrag bleibt ausdrücklich pending, bis ein Worker ihn ausführt. Die Darstellung ändert keine Backend-Rechte und schreibt keine Demo-Daten.

## 3.9 Owner-Setup und Member-Zugriff getrennt

Teilen bleibt vor der MCP-Anbindung möglich. Member sehen ein noch nicht fertiges Projekt in ihrer Liste mit „Setup pending“, aber ohne Projektlink. Die Einrichtung darf ausschließlich der aktive Owner eines freigegebenen Projekts öffnen. `GET /api/projects/:id/setup` prüft dies serverseitig; auch ein Admin oder Member mit persönlicher Freigabe wird abgewiesen.

`GET /api/projects/:id` prüft bei Ownern das Setup-Recht und bei anderen Personen das aktuelle App-Zugriffsrecht. `ProjectSetup.tsx` lädt diese autorisierte Antwort anstelle der allgemeinen Projektliste. Ein Member erhält niemals die Agenten-Anleitung; auch bei einem fertigen Projekt erscheint eine eigene Ansicht ohne Prompt. Bei einem Wechsel der Projekt-ID wird der Seitenzustand verworfen.

App-Zugriff benötigt jetzt zusätzlich bestätigte Anbindung und erfolgreiche Veröffentlichung: `projects.mcp_connected_at IS NOT NULL` und ein aktives Deployment desselben Projekts mit `status='succeeded'`. Migration `003_project_readiness` ergänzt den optionalen Zeitstempel ohne automatische Freischaltung. Ein vorhandenes Deployment allein reicht nicht. `can_setup`, `can_open` und `is_ready` werden aus aktuellen DB-Daten berechnet. Direkte URLs und `/access` prüfen dieselben Backend-Regeln; ausgeblendete Links sind nur die Darstellung.

Die echte MCP-Anbindung ist weiterhin offen. Es gibt keinen Browser-Endpunkt zum Setzen des Anbindungsdatums; das muss später der vertrauenswürdige Handshake erledigen. App-Hosting ist ebenfalls weiterhin offen, daher wird kein funktionierender App-Start behauptet. Bestehende Freigaben bleiben erhalten.
