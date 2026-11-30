# Terraform: HTTP API, Netzwerk ohne NAT und Release-Pipeline

Legt die Infrastruktur an, damit die Lambda `ssc-platform-backend` Cognito, S3 und SES erreicht und über API Gateway aufrufbar ist. Die Dateien sind Terraform-JSON (`*.tf.json`). Kommentare stehen unter dem Schlüssel `"//"`.

| Datei | Inhalt |
|---|---|
| `versions.tf.json`, `providers.tf.json` | Terraform- und Provider-Version, Region |
| `variables.tf.json` | Eingaben mit Beschreibung |
| `network.tf.json` | IPv6-Block fürs VPC, drei neue Dual-Stack-Subnets für die Lambda, Egress-Only Internet Gateway, eigene Route Table (nur `::/0`), S3-Gateway-Endpunkt, IPv6-Regel in den Sicherheitsgruppen |
| `api_gateway.tf.json` | HTTP API, Lambda-Integration, Route `ANY /api/{proxy+}`, Stage `$default`, Zugriffslogs, Lambda-Berechtigung |
| `iam.tf.json` | Permissions Boundaries `ssc-app-boundary` und `ssc-build-boundary`, Rolle und Rechte des Release-Workers, Rechte für die Plattform-Lambda (einreihen, Build-Status, Rücknahme) |
| `queues.tf.json` | SQS FIFO `ssc-release-jobs.fifo` mit Dead-Letter-Queue, Alarme für DLQ und Worker-Fehler |
| `worker.tf.json` | Worker-Lambda `ssc-release-worker` in den Dual-Stack-Subnets, Queue-Anbindung, Log-Gruppe |
| `events.tf.json` | EventBridge: fertiger Build weckt den Worker, Zeitplan für den Abgleich |
| `codebuild.tf.json` | Geteiltes CodeBuild-Projekt (bisher von Hand angelegt) |
| `outputs.tf.json` | API-URL, API-ID, Subnets, Queue-URL, Boundaries, Projektname |

Nicht von Terraform verwaltet: die Plattform-Lambda selbst (Code, Memory, VPC, Umgebungsvariablen), die RDS-Instanz und Cognito. Vom Worker verwaltet, nicht von Terraform: Rolle, Build-Rolle, ECR-Repository, Lambda-Funktion, Alias und Log-Gruppe **je App** (`backend/appResources.mjs`). Terraform hält die Steuerebene, der Worker die Ressourcen je Projekt.

## Release-Pipeline

Die Dateien `iam`, `queues`, `worker`, `events` und `codebuild` setzen den Entwurf von Seite 13 des Architektur-Atlas um. **Sie sind geschrieben und mit `terraform validate` geprüft, aber nicht angewendet.** Ein Apply ist ein eigener Schritt.

Vor dem ersten Apply:

1. **Zustand sichern.** Der Zustand liegt lokal und ohne Sperre (siehe Hinweise unten). Ein Apply aus CI braucht vorher ein S3-Backend mit Sperre. Bis dahin nur von einem Rechner aus anwenden.
2. **CodeBuild-Projekt importieren**, sonst legt Terraform ein zweites an:

   ```sh
   terraform import aws_codebuild_project.release_build <Name des vorhandenen Projekts>
   terraform plan
   ```

   Den Plan genau lesen: Er zeigt jede Abweichung zwischen der Handarbeit und `codebuild.tf.json` (Image, Rechenleistung, Rolle, Limits).
3. `release_source_bucket` und `platform_lambda_role_name` in `terraform.tfvars.json` setzen.
4. `terraform plan` prüfen. Es dürfen **keine** bestehenden Ressourcen ersetzt werden.

Nach dem Apply:

1. `bash scripts/deploy-worker.sh` lädt den Code der Worker-Lambda hoch (Terraform legt zunächst nur einen Platzhalter an).
2. An der Worker-Lambda `DATABASE_URL` setzen, wie bei der Plattform-Lambda. Sie gehört nicht in Terraform und damit nicht in den Zustand. Die übrigen Variablen setzt Terraform beim Anlegen. Danach ignoriert es sie (`ignore_changes`), damit der von Hand gesetzte Wert bleibt.
3. An der Plattform-Lambda setzen: `SSC_RELEASE_QUEUE_URL`, `SSC_APP_BOUNDARY_ARN`, `SSC_BUILD_BOUNDARY_ARN`, `SSC_CODEBUILD_PROJECT` (Werte aus `terraform output`). Erst damit ist die Pipeline in Produktion an. Ohne diese Variablen verhält sich alles wie vorher.
4. Zuerst nur **ein** Projekt freigeben: `SSC_CODEBUILD_PROJECT_ID` auf dessen ID setzen. Läuft das, die Variable entfernen.

Bewusste Grenzen:

- **Laufzeit `nodejs22.x`.** Der gepinnte AWS-Provider 5.x kennt `nodejs24.x` noch nicht. Ein Provider-Upgrade ändert bestehende Ressourcen und ist ein eigener Schritt.
- **Kein getrenntes Build-Konto.** Seite 14 verlangt es, weil der Build privilegiert läuft. Hier gibt es ein Konto und eine Build-Rolle je Projekt. Das ist die eigentliche Grenze zwischen den Apps, aber kein Ersatz für ein eigenes Konto.
- **Der Abgleich läuft jede Minute** (`reconcile_rate`). Das kostet etwa 43 200 kurze Aufrufe im Monat, unter fünf Cent (US-Referenzpreis). Sie halten die Datenbank nicht wach, weil RDS ohnehin dauerhaft läuft.
- **Worker-Timeout und Queue.** Die Sichtbarkeitsfrist der Queue ist das Sechsfache des Worker-Timeouts, wie AWS es empfiehlt. Die Lease in der Datenbank ist doppelt so lang wie der Timeout.

## Schnelles Veröffentlichen ausrollen (Seite 22)

Reihenfolge einhalten, sonst schlägt jedes Release fehl:

1. Migration `database/migrations/018_fast_deploys.sql` auf der Datenbank ausführen.
2. `terraform plan` prüfen, dann `terraform apply`. Neu sind nur zusätzliche Rechte: Lesen der Release-ZIPs und Nutzen des Lambda-Adapter-Layers für den Worker, Lesen und Schreiben statischer Dateien für die Plattform-Lambda.
3. `bash scripts/deploy-worker.sh`, danach `bash scripts/deploy-backend.sh`.
4. Je eine statische App und eine Node-App ohne Build veröffentlichen und die Dauer im Worker-Log ablesen.

Die Version des Lambda Web Adapter Layers steht in `backend/config.mjs`. `SSC_LAMBDA_ADAPTER_LAYER_ARN` überschreibt sie an Worker und Plattform-Lambda.

## Warum es kein NAT Gateway gibt

Eine Lambda in einer VPC hat keinen Internetzugang. Ein NAT Gateway löst das, kostet aber rund 42 $ im Monat (inklusive öffentlicher IPv4), auch ohne einen einzigen Nutzer. Die Plattform-Lambda braucht draußen nur drei Ziele: Cognito, S3 und SES. Alle drei sind ohne NAT erreichbar:

| Ziel | Weg |
|---|---|
| Cognito (SDK und JWKS) | IPv6. `cognito-idp.<region>.amazonaws.com` hat bereits IPv6-Adressen. |
| SES | IPv6 über `email.<region>.api.aws`. Das setzt `backend/waitlist.mjs` mit `useDualstackEndpoint: true`. |
| S3 | Gateway-Endpunkt, kostenlos, kein IPv6 nötig. |
| RDS | Route `local` innerhalb der VPC. |

Das Egress-Only Internet Gateway kostet weder Stunden- noch Datengebühren. Kunden-Apps sind nicht betroffen: Sie laufen ohne VPC und haben ihren Zugang vom Lambda-Dienst.

## Was das bedeutet

- **Ausgehendes IPv4 gibt es nicht.** Jedes neue Ziel braucht eine IPv6-Adresse. Vorher prüfen: `dig +short AAAA <host>`. Stripe (`api.stripe.com`) hat heute keine.
- **Keine feste Ausgangsadresse.** Ein Partner mit IP-Allowlist lässt sich so nicht bedienen.
- **`AWS_USE_DUALSTACK_ENDPOINT` nie als Umgebungsvariable setzen.** Sie würde S3 vom Gateway-Endpunkt wegleiten und Cognito auf `cognito-idp.<region>.api.aws` schicken. Diesen Namen gibt es nicht. `useDualstackEndpoint: true` gehört einzeln an den Client, dessen Standard-Endpunkt kein IPv6 hat.
- **Neue SDK-Clients prüfen.** Der spätere Release-Worker (CodeBuild, ECR, Lambda) braucht `useDualstackEndpoint: true`. Deren Standard-Endpunkte haben kein IPv6. Beim SQS-Client zusätzlich `useQueueUrlAsEndpoint: false` setzen: Sonst nimmt das SDK den Host der Queue-URL (`sqs.<region>.amazonaws.com`, kein IPv6) und ignoriert den Dual-Stack-Endpunkt. Das Senden hängt dann bis zur Frist.
- **Das App-Gateway ruft App-Funktionen über `lambda.<region>.api.aws` auf** (Dual-Stack, `backend/awsClient.mjs`). Die Plattform-Lambda braucht dafür `lambda:InvokeFunction` auf `ssc-app-*:*`, das steht in `iam.tf.json` (`InvokeAppVersions`).
- **Fehler zeigen sich als Timeout** im jeweiligen Codepfad, nicht beim Deployment. Darum gibt es die Probe unten.

## Umstellung: Reihenfolge einhalten

Die Reihenfolge verhindert, dass die Plattform ohne Ausgang dasteht.

1. **Variablen eintragen.** `terraform.tfvars.json` um `lambda_subnet_cidrs` und `lambda_security_group_ids` ergänzen (Vorlage: `terraform.tfvars.example.json`). `public_subnet_cidr` ist entfallen. `lambda_subnet_ids` sind zunächst die bisherigen Subnets, daraus liest Terraform VPC und Zonen. Nach dem Umstellen der Lambda (Schritt 5) die neuen IDs aus `terraform output lambda_subnet_ids` eintragen. `terraform plan` zeigt dann "No changes".
2. **Neues Netz anlegen, NAT noch bestehen lassen.** Der letzte Commit (`NAT Gateway ... entfernen`) darf noch nicht angewendet werden. Wer den Stand davor braucht: `git checkout 3f77b65 -- terraform`. Dann `terraform plan` und `terraform apply`. Das legt nur neue Ressourcen an.
3. **SES-Änderung deployen:** `bash scripts/deploy-backend.sh`.
4. **Probe laufen lassen:**
   ```sh
   terraform output -json lambda_subnet_ids        # IDs der neuen Subnets
   bash scripts/egress-probe.sh subnet-a,subnet-b,subnet-c
   ```
   Fünf Prüfungen müssen grün sein (Cognito JWKS, Cognito SDK, SES, S3, RDS-Port). Die sechste, `api.stripe.com`, **muss scheitern**. Gelingt sie, gibt es noch einen IPv4-Weg und die Umstellung ist nicht sauber.
5. **Lambda umstellen:**
   ```sh
   bash scripts/set-lambda-network.sh subnet-a,subnet-b,subnet-c
   ```
   Danach Anmeldung mit MFA, einen Seitenaufruf mit bestehender Sitzung (JWKS), einen Eintrag auf der Warteliste (SES) und einen Release-Upload (S3) durchspielen.
6. **NAT entfernen.** Jetzt den aktuellen Stand anwenden: `terraform apply`. Das Terraform entfernt NAT Gateway, Elastic IP, öffentliches Subnet und die alte Route Table.

**Rückweg bei Problemen in Schritt 4 oder 5:** Die alten Subnet-IDs stehen in `lambda_subnet_ids`. Mit
`bash scripts/set-lambda-network.sh <alte IDs> --ipv4` ist die Lambda in einem Befehl zurück auf dem NAT-Weg, solange das NAT Gateway noch besteht.

## Wenn ein Ziel kein IPv6 kann

Das Problem tritt bei Stripe auf, wahrscheinlich auch bei SSO-Anbietern. **Kein NAT Gateway anlegen.** Stattdessen eine zweite, winzige Lambda **ohne** VPC-Anbindung bauen:

- Eine Lambda außerhalb der VPC hat vom Lambda-Dienst aus vollen IPv4- und IPv6-Zugang und kostet im Leerlauf nichts.
- Die Plattform-Lambda ruft sie über `lambda.<region>.api.aws` (`useDualstackEndpoint: true`) auf und lässt die Verbindung stellvertretend aufbauen.
- Für Zahlungen ist das ohnehin die bessere Bauform: Zahlungsaufrufe und Webhooks gehören nicht neben die Datenbank.
- Diese Lambda darf keine Datenbankzugangsdaten und nur die Rechte bekommen, die der jeweilige Aufruf braucht.

Sie ist noch nicht gebaut. Sie entsteht, sobald das erste IPv4-only-Ziel gebraucht wird.

## Ablauf bei einer Neuinstallation

1. Das alte API Gateway (`wqxnu6pguf`) löschen. Terraform legt eine neue API mit neuer ID an.
2. `terraform.tfvars.example.json` nach `terraform.tfvars.json` kopieren und die drei Variablen prüfen.
   - `lambda_subnet_cidrs`: drei freie /24-Blöcke im VPC-CIDR, die sich nicht mit bestehenden Subnets überschneiden. Im Default-VPC sind `172.31.101.0/24` bis `172.31.103.0/24` frei.
   - `lambda_security_group_ids`: die Sicherheitsgruppen der Lambda. Terraform ergänzt dort ausgehend TCP 443 nach `::/0`, denn die Standardregel erlaubt nur IPv4. Ohne diese Regel laufen alle IPv6-Aufrufe in ein Timeout. Gibt es die Regel schon, schlägt `terraform apply` mit einem Duplikat fehl. Dann die vorhandene Regel in Terraform importieren oder aus der Konsole löschen.
3. Anmelden und ausführen:

   ```sh
   aws login
   cd terraform
   terraform init
   terraform plan
   terraform apply
   ```

4. `api_endpoint` aus der Ausgabe als `target` des Proxys `/api` in `vite.config.ts` eintragen.
5. Lambda auf die neuen Subnets umstellen (`scripts/set-lambda-network.sh`, `Ipv6AllowedForDualStack` wird dabei gesetzt), Memory auf 512 MB erhöhen, dann Anmeldung testen.

## Hinweise

- Der Zustand liegt lokal in `terraform.tfstate` und ist per `.gitignore` ausgeschlossen. Für Teamarbeit später ein S3-Backend ergänzen.
- Die Lambda-Subnets haben eine eigene Route Table. Nach dem Entfernen der alten Zuordnung fallen die bisherigen Subnets auf die Main Route Table zurück. Andere Ressourcen darin, z. B. RDS, behalten den Zugriff im VPC.
- Lambda verlangt für ausgehendes IPv6, dass jedes gewählte Subnet einen IPv4- und einen IPv6-Block hat und `Ipv6AllowedForDualStack` an der Funktion gesetzt ist.
- Die Kosten sind Planwerte aus Listenpreisen. Erst die Rechnung des Folgemonats belegt die Ersparnis.
- Das Passwort der Datenbank und die Cognito-Secrets gehören nicht in diese Dateien.
