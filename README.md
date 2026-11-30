# Small Software Cloud

Source available under the [Sustainable Use License 1.0](LICENSE.md). You may run
your own instance for personal or internal business use. The license restricts
offering the software as a competing commercial service. It is **not** an
OSI-approved open-source license. The software is hosted by its author at
[eli Cloud](https://eli-cloud.com).

To run your own instance, start with [Self-hosting](docs/SELF_HOSTING.md).
The public code includes the platform, MCP server, deployment worker, database
migrations and Cloudflare Worker. AWS Cognito, PostgreSQL, S3, Lambda, API Gateway
and Cloudflare accounts must be supplied by the operator.

React, Vite and TypeScript UI with a Cognito authentication backend.
Requires Node.js 22.13 or newer (including `node:sqlite`).

```sh
npm install
cp .env.example .env.local
# Fill in the backend-only Cognito settings and a random SESSION_SECRET.
npm run dev
```

Open http://127.0.0.1:5173. Vite forwards `/api` to the authentication process on
127.0.0.1:3001. Use the same hostname as `APP_ORIGIN`; `localhost` and `127.0.0.1`
are different origins. `npm run dev` starts both processes and stops both if either exits.
For an already running Vite instance, use `npm run dev:auth` separately.

## Cognito configuration

The integration follows the October 30 decision in the
[architecture specification](https://app.notion.com/p/4072573bd32b81d0bf92c0fcab4df6ae):
our own authentication UI, a confidential backend app client, SRP password
authentication, and server-side sessions. The console's Express/OIDC example
implements managed-login redirects, which are a different flow.

Configure the existing pool and app client in eu-central-1:

- Use email as the sign-in identifier. Keep public self-registration disabled.
- Enable `ALLOW_USER_SRP_AUTH`. No IAM credentials are needed by this application's
  sign-in endpoints. The app client secret is required and remains backend-only.
- Require authenticator/TOTP MFA; keep SMS disabled for this first integration.
- Administratively create the operator account with a verified recovery email and
  a temporary password. The user sets their permanent password and enrolls their
  authenticator through the app. Never put these credentials in Git or chat.
- Keep Cognito's user-existence error protection enabled. Configure email recovery
  and an appropriate password policy. Existing OAuth domain/callback settings can
  remain for later identity-provider integration; they are unused by direct SRP.

Set `SSC_AWS_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_APP_CLIENT_ID`,
`COGNITO_CLIENT_SECRET`, `SESSION_SECRET`, and `APP_ORIGIN` in `.env.local`.
Generate the session signing key with `openssl rand -hex 32`.
`.env.local` and `.data/` are ignored by Git. Never use `VITE_` variables for secrets.
The Cognito SRP helper dependency is pinned because its matching BigInteger
implementation is imported by the backend.

## Early-access signup

The landing page form posts to `POST /api/waitlist`. Each new address is stored in
`public.waitlist_signups` (migration `013_waitlist_signups`), which is the record of
the signup. An address that is already on the list is ignored without an error, so
repeated submissions create no second row and no second mail. `invited_at` stays empty
until you invite the person.

After storing, the backend sends two mails through Amazon SES: a notification to the
platform admin and a confirmation to the person. Both are best effort. If one fails
the signup still counts and the log records a warning with the error name only. The
log never contains the address. The endpoint is limited to five requests per hour and
IP address and uses the normal CSRF protection.

Set both variables on the backend Lambda, or neither:

- `SSC_WAITLIST_SENDER`: a verified SES identity in `eu-central-1`.
- `SSC_WAITLIST_RECIPIENT`: the admin address that receives the notifications.

Without them signups are still stored, only no mail is sent. Steps that need the AWS
console, because the Lambda role is not managed by Terraform:

1. In SES (`eu-central-1`) verify the sender, either the domain `eli-cloud.com` or one address.
2. While the account is in the SES sandbox, SES only delivers to verified addresses.
   Verify the admin address; confirmations to other people only arrive after you
   request SES production access (SES console, Account dashboard).
3. Allow `ses:SendEmail` on the Lambda execution role.
4. Set the two variables in the Lambda configuration.

## Contact page

`/contact` is public and linked as **Contact us** in the landing-page and platform footers.
The form sends `POST /api/contact` through the same Origin, session and CSRF protections
as the waitlist. It sends one plain-text email to `SSC_CONTACT_RECIPIENT`; the visitor's
address is set as Reply-To. The recipient is configured on the backend and cannot be chosen
by the browser. After SES accepts the owner notification, a second email confirms receipt
to the visitor, addressing them by last name and naming their selected topic in the subject.
The display name is `eli Cloud No Reply`; the verified sender address remains unchanged.
No contact message is stored in the application database.

Configure `SSC_CONTACT_SENDER` and `SSC_CONTACT_RECIPIENT` in the backend's AWS region.
If it is absent, the existing `SSC_WAITLIST_SENDER` is reused. The Lambda role needs
`ses:SendEmail` for the sender and destination. In the SES sandbox,
the configured recipient and visitor addresses must also be verified for delivery. To confirm
requests from arbitrary visitors, SES production access is required. The existing IPv6 SES endpoint is used;
this feature does not require NAT or additional infrastructure.

Without a configured sender, or if SES rejects the email, the API returns 503 and the
form keeps the visitor's input for retry. Success means SES accepted the message, not
that it has reached the inbox. If only the visitor confirmation fails, the inquiry remains
accepted and a warning is logged; it must not be resubmitted. Delivery was tested with an injected SES client; the
test suite never sends an actual email. Sender settings and real inbox delivery still
need to be checked in the deployed environment. The IP rate limit is five attempts per
hour **per backend process** (the existing application convention), not a global Lambda
quota. Origin/CSRF validation, field limits and a honeypot also apply.

Future entry points should reuse this page rather than create separate forms:

- Footer: `/contact?source=footer`
- Enterprise pricing: `/contact?topic=enterprise&source=pricing`
- Enterprise page: `/contact?topic=demo&source=enterprise`

`ContactLink` in `src/pages/landing/PublicChrome.tsx` provides typed `topic` and `source`
properties for these links. Unknown URL values fall back to the general topic/direct
source. Pricing plans and an Enterprise page have not been introduced by this change.

## API documentation

The whole HTTP API is documented as an OpenAPI 3 spec in one file, `backend/openapi.mjs`.
Paths are written as `@openapi` comments at the bottom of that file; reusable schemas,
responses and parameters sit in the `definition` object above them. When you add or change
a route, update the spec in the same commit.

- `GET /api/docs`: interactive Swagger UI. **Local development only.**
- `GET /api/openapi.json`: the raw spec. **Local development only.**
- MCP resource `ssc://schemas/openapi/v1`: the same spec for signed-in coding agents.

The two HTTP routes are not mounted when `NODE_ENV=production`, so `eli-cloud.com` and the
API Gateway URL both answer 404. The spec lists every route, including `/admin/*`, and
would otherwise give anyone without an account a map of the API. MCP does not depend on
the HTTP routes: `backend/mcpServer.mjs` imports the spec object directly. Locally the
routes are mounted before `express-session`, so viewing them creates no
`platform_sessions` rows. Open http://127.0.0.1:5173/api/docs (Vite forwards `/api`).

To call a write route from "Try it out", first call `GET /auth/session` and send the
returned `csrfToken` as `X-CSRF-Token`; the spec describes the exact requirements.

## Authentication behavior

- `POST /api/auth/sign-in`: SRP authentication. No session identity is established
  until all challenges have succeeded.
- `POST /api/auth/challenge`: supports `NEW_PASSWORD_REQUIRED`, `MFA_SETUP`, and
  `SOFTWARE_TOKEN_MFA`. A QR code is generated locally from the enrollment URI; the setup key remains available under “Can’t scan the code?”. Neither is sent to an external QR service.
- `GET /api/auth/session`: restores display identity/pending state and initializes
  a synchronizer CSRF token. Never returns Cognito tokens or provider sessions.
- `GET /api/me`: returns verified identity, or 401 without a valid platform session.
- Password recovery: `/api/auth/forgot-password` and `/api/auth/reset-password`.
  Resetting a password does not automatically sign the user in.
- `POST /api/auth/sign-out`: deletes the platform session; replaying its cookie fails.
  This is local session logout, not global logout of all Cognito devices.
- `POST /api/auth/sign-up`: always denied. Direct Cognito registration must also
  remain disabled in the pool.

The backend verifies signatures, issuer, token type, client, expiry, and matching
subjects for both ID and access tokens with `aws-jwt-verify`. The session contains
only identity, absolute expiry, CSRF state, and transient challenge/reset state.
Passwords and Cognito access/ID/refresh tokens are not persisted. Sessions expire
no later than the original token expiry or one hour; users then sign in again.
Refresh-token renewal is intentionally not implemented in this first version.
Provider revocation or account changes are not polled during an existing platform
session; immediate remote revocation needs a platform account/session policy.

Session IDs are rotated when authentication begins and when it succeeds. Cookies
are HttpOnly, host-only, SameSite=Lax, and Secure with a `__Host-` name in production.
Writes require a matching Origin and CSRF token. Authentication requests are rate
limited. Responses are not cached, and provider errors are mapped to fixed messages.

SQLite stores sessions across restarts on one application instance. Session IDs
are hashed in storage; the directory/file use restrictive filesystem permissions.
Transient MFA setup material is sensitive: protect the database and do not back it
up to public storage. A horizontally scaled or Lambda deployment needs a shared
session store with the same explicit expiry/revocation behavior, such as DynamoDB.
The local rate limiter is also per process.

## Scope

The planned platform database is PostgreSQL. Local development uses the dedicated
`small_software_cloud_dev` database and `ssc_dev` login role on `127.0.0.1:5432`.
Store the connection string in the backend-only `DATABASE_URL` in `.env.local`.
The local machine currently runs Homebrew PostgreSQL 16; do not start another
PostgreSQL version on the same port. `sslmode=disable` is for this loopback-only
development connection; production must use verified TLS.

The platform schema is installed locally with eight domain tables, foreign keys,
checks, ownership and timestamp triggers, and migration history. See
[database/README.md](database/README.md) for schema details and integration checks.
The backend now connects through `pg` and checks current platform permissions
in PostgreSQL. Authentication sessions still use SQLite. See
[server authorization](docs/server-authorization.md) for the implementation guide.

The active project, team, account and admin routes read PostgreSQL-backed APIs.
The original demo components remain as reference code but are no longer routed.
Platform admins see all project metadata without app or sharing access.
Platform/admin API authorization is implemented in `backend/platform.mjs` and
`backend/authorization.mjs`. Login provisions an ordinary platform user; it never
automatically grants admin rights. The UI now shows the real personal lists and platform administration at `/admin`.
Releases are built and published automatically as soon as the agent uploads them: one command,
no approval in the platform (see [MCP contract](docs/mcp-contract.md), "Release upload", and
`database/README.md`, "Automatic build and deployment"). Customer-app ingress (opening a published app in the
browser in production) and the AWS stop worker are not implemented yet.

Backend and frontend logs share one request id, from the `X-Request-Id`
response header to `audit_events.request_id`; see [logging](docs/logging.md)
for levels, where logs are written, and how to trace one request.

## Checks

```sh
npm run build          # Type checking and production assets
npm run lint
npm run check:design   # Preserve base styles and design tokens
npm run test:authorization # Real PostgreSQL + HTTP permission tests
npm run test:auth      # Backend sessions, challenges, SRP and signed JWT tests
npx playwright test    # UI, keyboard, accessibility and challenge flow tests
```

Browser tests use an HTTP fixture for identity; they never authenticate against
AWS or enable a production mock mode. Backend tests use a fake Cognito transport
and real signature verification against locally generated RSA keys. A real first
login with the operator's account and authenticator remains a manual acceptance
check. Screenshots are written to `screenshots/` (ignored by Git).

## Architecture atlas

`docs/architecture/ssc-architecture-v3.drawio` is the editable architecture atlas (21 pages, open it
in draw.io). Each page shows what runs today, marks proposals clearly, and ends with a short
explanation, a list of topics to study, and check questions. Build it with the system Python
(the Homebrew Python here has a broken `pyexpat`):

```sh
/usr/bin/python3 docs/data-model/build_schema.py   # only after a migration changed the schema
/usr/bin/python3 docs/architecture/build.py
```

One module per page lives in `docs/architecture/pages/`. Do not edit the `.drawio` file by hand:
the next build overwrites it.

## Deleting a project

The owner of a project and every platform admin can delete a project for good. The button **Delete project**
exists only on the project page: in the **Settings** tab, or in the right-hand column while the project has no
tabs yet. It is confirmed by typing the project name. Platform admins can open every project; members only
open projects shared with them and cannot delete them. `DELETE /api/projects/:id` answers `202`, blocks the project at once and writes a row
in `project_deletions`. The release worker then removes everything that was created for the project and
only afterwards the database rows: the Lambda function (with versions and alias), the ECR repository with
its images, the log group, the execution and build roles, and all S3 objects including every version and
delete marker under `projects/<id>/`. It checks with AWS that nothing is left. The audit log stays.

- It runs once a minute from the worker's reconcile schedule and locally from the background loop. Each step
  can be repeated. A failing step is retried with growing waits (1, 5, 15 minutes, then every 15 minutes). After ten failures the
  deletion is marked `failed`, the project stays blocked and a platform admin sees the error on the
  administration page and can restart it (**Retry deletion**, which also skips the wait of a pending retry). Nothing is given up silently.
- The project stays visible with **Deleting…** until AWS is empty. `GET /api/projects/:id/deletion` answers `200`
  with the state while the removal is running and `204` once everything is gone. Only then does the interface
  leave the project. Errors from AWS are shown in the project's **Logs** tab, never in the project list.
- Names come from the project ID (`backend/appNames.mjs`), not from stored rows, so projects created before
  this feature are cleaned up as well.
- **Before the first deletion, apply Terraform.** `terraform/iam.tf.json` adds the policy
  `ssc-release-worker-deletion` (delete rights limited to `ssc-app-*`, `ssc-build-*`, `ssc/app/*` and
  `projects/*`, including `iam:GetRole` for the final check that the roles are gone, which IAM evaluates against the
  role name without its path). Without it, deletions fail with `AccessDenied` and stay visible as failed.
- A project with recorded AWS resources is never removed from the database by a process that has no AWS access.
- Test: `npm run test:deletion` (real PostgreSQL, AWS faked).

## Production process

```sh
npm run build
NODE_ENV=production APP_ORIGIN=https://your-domain npm start
```

Terminate HTTPS at a trusted reverse proxy and forward all `/api` requests to this
process. The process binds to loopback and serves `dist/` in production. Enable
`TRUST_PROXY=1` only for one trusted proxy that overwrites forwarding headers.
The client secret and session signing key belong in protected deployment secrets.
A static CloudFront/S3 upload alone cannot run this backend; deploy the backend
and route `/api` without caching before using the public site for authentication.

Official references: [Cognito API authentication flows](https://docs.aws.amazon.com/cognito/latest/developerguide/authentication-flows-selection-sdk.html),
[TOTP setup](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AssociateSoftwareToken.html),
[JWT verification](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html).


### MCP connection

The platform hosts the MCP server itself at `POST /api/mcp` (Streamable HTTP,
`https://mcp.eli-cloud.com/mcp` in production). The user pastes one message into their agent:
`fetch https://eli-cloud.com/agent to get me set up with eli Cloud`. The agent adds the MCP
server, the user signs in once in the browser (OAuth, or a sign-in link for the first run),
and the agent creates projects and deploys to them. Connected tools can be removed in
Settings. See docs/mcp-contract.md.

### Plattform-API auf AWS Lambda vorbereiten

Der Einstieg `backend/lambda.handler` erwartet API Gateway HTTP API mit
Payload-Version 2.0. Für das Deployment-Paket werden `backend/`, `mcp/`
und die Produktionsabhängigkeiten benötigt. Als Runtime Node.js 24 verwenden.

- Migrationen bis einschließlich `020_agent_login` aus einem Netz mit
  Zugriff auf RDS anwenden. Dem Backend-Benutzer Zugriff auf die Sitzungstabelle
  sowie die übrigen benötigten Plattformtabellen geben.
- Lambda und RDS in dieselbe VPC legen. RDS akzeptiert TCP 5432 von der
  Sicherheitsgruppe der Funktion. Es gibt kein NAT Gateway: Die Funktion geht
  ausgehend nur über IPv6 ins Netz (Egress-Only Internet Gateway), S3 über einen
  Gateway-Endpunkt. Ausgehendes IPv4 ist bewusst nicht vorhanden. Jedes neue Ziel,
  das die Funktion aufrufen soll, muss eine IPv6-Adresse haben, siehe
  [terraform/README.md](terraform/README.md). AWS-SDK-Clients, deren Standard-Endpunkt
  kein IPv6 hat (SES), bekommen `useDualstackEndpoint: true` einzeln im Code.
  `AWS_USE_DUALSTACK_ENDPOINT` darf nicht auf der Lambda gesetzt werden: Sonst würde S3
  am Gateway-Endpunkt vorbeilaufen und Cognito einen nicht existierenden Namen ansprechen.
- `APP_ORIGIN` auf den HTTPS-Origin des Frontends setzen. Das Frontend soll
  `/api` unter demselben Origin an die HTTP API weiterleiten. Cognito-Konfiguration
  und `SESSION_SECRET` als Lambda-Umgebungsvariablen setzen.
- **Veröffentlichte Apps öffnen („Open published apps“).** Jede App ist eine private Lambda ohne
  öffentliche Adresse. Den Eingang bildet das App-Gateway (`backend/appGateway.mjs`) in der
  Plattform-Lambda. Mit `SSC_APP_DOMAIN` (`eli-cloud.app`) bekommt jede App die Adresse
  `https://<projekt-id>.<domain>`. Die Domain muss eine **andere Website** sein als `APP_ORIGIN`,
  sonst könnte App-Code Cookies der Plattform setzen. Die Konfiguration lehnt gleiche, Ober- und
  Unterdomains ab. Der Cloudflare-Worker leitet `*.<domain>` an `/api/app-gateway` weiter und setzt
  dabei `x-ssc-app-host`. `SSC_APP_BOUNDARY_ARN` muss ebenfalls gesetzt sein, daraus liest das Gateway
  das AWS-Konto der App-Funktionen. Einmalige Schritte:
  Die Einrichtung steht im nächsten Punkt („Umzug“). `APP_DOMAIN` in `wrangler.jsonc` muss dieselbe Domain
  nennen wie `SSC_APP_DOMAIN`.
- **Umzug der Plattform von `eli-cloud.app` auf `eli-cloud.com`.** Danach ist `eli-cloud.com` die
  Plattform und `eli-cloud.app` nur noch die App-Domain (`<projekt-id>.eli-cloud.app`). Solange
  `APP_ORIGIN` noch `https://eli-cloud.app` ist, lehnt die Konfiguration `SSC_APP_DOMAIN=eli-cloud.app`
  ab. Cognito (die Anmeldung läuft über die API, ohne Weiterleitung), CORS (der Browser spricht nur den
  Worker unter demselben Origin an) und die SES-Absenderdomain (`eli-cloud.app` bleibt registriert) müssen
  nicht geändert werden. Reihenfolge, damit nichts ausfällt:
  1. Cloudflare: Beim Worker `small-software-cloud` unter *Settings → Domains & Routes* die Custom Domains
     `eli-cloud.com` und `mcp.eli-cloud.com` hinzufügen. Die DNS-Einträge legt Cloudflare selbst an.
  2. IAM: Der Rolle der Plattform-Lambda (`ssc-platform-backend`) eine Inline-Policy geben, die
     `lambda:InvokeFunction` auf `arn:aws:lambda:<region>:<konto>:function:ssc-app-*:*` erlaubt.
     Terraform hängt sie nur an, wenn `platform_lambda_role_name` gesetzt ist (`terraform/iam.tf.json`).
  3. Datenbank: Migrationen anwenden (zuletzt `016_project_deletion`) (`python3 database/manage.py migrate`).
     Das Backend startet sonst nicht mehr.
  4. Plattform-Lambda: `APP_ORIGIN=https://eli-cloud.com` setzen, dann `bash scripts/deploy-backend.sh`.
     Ab hier nennt das Backend `eli-cloud.com` als Server-Adresse des Publish-Skripts.
  5. `npm run build && npx wrangler deploy`. Danach zeigt `https://eli-cloud.com` die Plattform, und
     `https://eli-cloud.app` leitet dorthin um. Alle Nutzer melden sich einmal neu an, weil Cookies nicht
     domainübergreifend gelten. `mcp.eli-cloud.app` bleibt erreichbar, bestehende KI-Verbindungen laufen weiter.
  6. Apps freischalten: `SSC_APP_DOMAIN=eli-cloud.app` an der Plattform-Lambda setzen (verlangt
     `SSC_APP_BOUNDARY_ARN`, das beim Veröffentlichen ohnehin gesetzt sein muss). In der Zone `eli-cloud.app`
     die Worker-Route `*.eli-cloud.app/*` anlegen und einen DNS-Eintrag `*` (AAAA, `100::`, proxied) ergänzen.
- Lambda stellt `AWS_REGION` automatisch bereit. `SSC_AWS_REGION` dient der lokalen Konfiguration.
- `DATABASE_URL` direkt in Lambda setzen. Die URL braucht den RDS-Endpunkt,
  `sslmode=verify-full` und `sslrootcert=/var/task/certs/rds-ca.pem`, wenn das
  RDS-CA-Bundle im Paket unter `certs/rds-ca.pem` liegt.

Der Lambda-Einstieg speichert Plattform-Sitzungen in PostgreSQL. Der lokale
Start verwendet weiterhin SQLite. Der Release-Worker ist eine eigene Lambda
(`backend/worker.handler`, `scripts/deploy-worker.sh`, Infrastruktur in `terraform/`).
Das öffentliche App-Gateway, mit dem ein Member eine veröffentlichte App im
Browser öffnet, ist noch ein eigener Ausbauschritt (Entwurf: Atlas-Seite 16).

### Ausrollen: Reihenfolge

Drei Ziele, in dieser Reihenfolge:

1. `bash scripts/deploy-backend.sh` (Lambda `ssc-platform-backend`)
2. `bash scripts/deploy-worker.sh` (Lambda `ssc-release-worker`; nur nötig, wenn sich Code unter `backend/` ändert, den der Worker nutzt)
3. `npm run build && npx wrangler deploy` (Frontend über Cloudflare, Assets aus `dist/`)

Das Frontend kommt zuletzt, weil die Nachricht, die der Nutzer kopiert, auf `/agent` zeigt und die Anleitung
dort auf das Backend verweist. Wäre das Frontend zuerst live, liefe der Agent bis zum Backend-Deploy ins Leere.

Für `020_agent_login`: Die Migration entfernt die Tabellen der Einmalschlüssel. Migration, Backend, Worker
und Cloudflare Worker deshalb direkt nacheinander ausrollen. An der Backend-Lambda
`SSC_MCP_URL=https://mcp.eli-cloud.com/mcp` setzen. Bestehende KI-Verbindungen müssen sich neu anmelden.

Danach prüfen: `https://eli-cloud.com/agent` liefert Markdown,
`https://mcp.eli-cloud.com/.well-known/oauth-protected-resource/mcp` nennt die MCP-Adresse,
`https://eli-cloud.com/api/releases/eli.mjs` liefert JavaScript, und in der Zeile
`const DEFAULT_SERVER = '…'` steht die echte Adresse, nicht `__SSC_SERVER_ORIGIN__`. Offene Browser-Tabs
behalten das alte Frontend, bis die Seite hart neu geladen wird (Cmd+Shift+R).

Zeitlimit der Backend-Lambda: Der MCP-Server richtet seinen Zeitpuffer nach der Restlaufzeit aus
(`x-lambda-deadline`, gesetzt in `backend/lambda.mjs`, höchstens 25 Sekunden). API Gateway bricht nach
30 Sekunden ab (`terraform/api_gateway.tf.json`), daher sind 29 Sekunden die sinnvolle Obergrenze für die
Lambda selbst. Prüfen und setzen:

```sh
aws lambda get-function-configuration --function-name ssc-platform-backend --region eu-central-1 --query Timeout
aws lambda update-function-configuration --function-name ssc-platform-backend --region eu-central-1 --timeout 29
```

Der Release-Worker braucht kein `APP_ORIGIN`: `loadConfig(..., { auth: false })` prüft es nicht.
Springt der CloudWatch-Alarm `ssc-release-worker-errors` an, zuerst die Log-Gruppe
`/aws/lambda/ssc-release-worker` nach `worker startup failed` durchsuchen.
