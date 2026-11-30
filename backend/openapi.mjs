import swaggerJsdoc from 'swagger-jsdoc'
import { fileURLToPath } from 'node:url'

// Die gesamte API-Dokumentation liegt bewusst in dieser einen Datei. Die Pfade stehen
// als @openapi-Kommentare weiter unten, wiederverwendbare Bausteine (Schemas, Antworten,
// Parameter) in `definition`. swagger-jsdoc setzt beides zur fertigen Spezifikation
// zusammen, die als Swagger-UI, als JSON und als MCP-Resource ausgeliefert wird.
//
// Der Server ist relativ ("/api"), weil Frontend und API denselben Origin teilen: lokal
// über den Vite-Proxy, in Produktion über API Gateway. So stimmt die Spec überall.

const errorResponse = (description) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
})

const definition = {
  openapi: '3.0.3',
  info: {
    title: 'Eli Cloud Platform API',
    version: '0.2.0',
    description: [
      'HTTP-Schnittstelle der Plattform. Alle Pfade liegen unter `/api`.',
      '',
      '**Browser-Routen** (Auth, Platform, Admin, Projects, Releases) nutzen eine Session per',
      'Cookie. Schreibende Anfragen (alles außer GET/HEAD) brauchen zusätzlich den Header',
      '`Origin` (gleicher Origin wie das Frontend), den Header `X-CSRF-Token` und',
      '`Content-Type: application/json`. Das CSRF-Token liefert `GET /auth/session`.',
      '',
      '**Remote-MCP** (`/mcp`) hat weder Cookie noch CSRF. Der Agent weist sich mit einem',
      'Zugriffs-Token im Header `Authorization` aus, das er per OAuth oder Login-Ticket',
      'bekommt. Details stehen in `docs/mcp-contract.md`.',
      '',
      'Fehler haben immer die Form `{ "error": "...", "requestId": "..." }`.',
    ].join('\n'),
  },
  servers: [{ url: '/api', description: 'Gleicher Origin wie das Frontend' }],
  tags: [
    { name: 'Auth', description: 'Anmeldung, Challenges, Passwort-Reset und Sitzung' },
    { name: 'Platform', description: 'Übersicht und Profil des angemeldeten Nutzers' },
    { name: 'Admin', description: 'Nur für Plattform-Admins' },
    { name: 'Projects', description: 'Projekte anlegen, ansehen und freigeben' },
    { name: 'Agent Sign-in', description: 'OAuth und Login-Ticket für Agenten (ohne Cookie und CSRF)' },
    { name: 'Agent Access', description: 'Zustimmung und Widerruf durch den angemeldeten Nutzer' },
    { name: 'Releases', description: 'Release-Prüfung und Build (nur Projekt-Owner)' },
    { name: 'Waitlist', description: 'Öffentliche Warteliste der Landing Page' },
    { name: 'Remote MCP', description: 'MCP-Server für Coding-Agenten (JSON-RPC)' },
    { name: 'Docs', description: 'Diese Dokumentation selbst' },
  ],
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'ssc.sid',
        description: 'Plattform-Session. In Produktion heißt das Cookie `__Host-ssc.sid`.',
      },
      csrfToken: {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
        description: 'Pflicht für schreibende Browser-Routen, Wert aus `GET /auth/session`.',
      },
      agentToken: {
        type: 'http',
        scheme: 'bearer',
        description: 'Zugriffs-Token eines Agenten, eine Stunde gültig.',
      },
    },
    parameters: {
      ProjectId: {
        name: 'id',
        in: 'path',
        required: true,
        description: 'ID des Projekts.',
        schema: { type: 'string', format: 'uuid' },
      },
      UserId: {
        name: 'userId',
        in: 'path',
        required: true,
        description: 'ID des Nutzers.',
        schema: { type: 'string', format: 'uuid' },
      },
      ReleaseId: {
        name: 'releaseId',
        in: 'path',
        required: true,
        description: 'ID des Release-Antrags.',
        schema: { type: 'string', format: 'uuid' },
      },
    },
    responses: {
      BadRequest: errorResponse('Ungültige Eingabe.'),
      Unauthorized: errorResponse('Nicht angemeldet.'),
      Forbidden: errorResponse('Keine Berechtigung, oder die CSRF-/Origin-Prüfung ist fehlgeschlagen.'),
      NotFound: errorResponse('Nicht gefunden.'),
      Conflict: errorResponse('Der aktuelle Zustand erlaubt die Aktion nicht.'),
      TooManyRequests: errorResponse('Zu viele Anfragen, kurz warten.'),
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: { type: 'string', example: 'Sign in to continue.' },
          csrfToken: { type: 'string', description: 'Aktuelles CSRF-Token der Session, falls vorhanden.' },
          requestId: { type: 'string', description: 'Dieselbe ID steht im Header `X-Request-Id` und in den Logs.' },
        },
      },
      SessionUser: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Cognito-Subject des Nutzers.' },
          issuer: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          initials: { type: 'string' },
          avatar: { type: 'integer' },
        },
      },
      Challenge: {
        type: 'object',
        nullable: true,
        description: 'Offene Anmelde-Aufgabe, solange der Nutzer sie noch nicht beantwortet hat.',
        properties: {
          kind: { type: 'string', enum: ['NEW_PASSWORD_REQUIRED', 'MFA_SETUP', 'SOFTWARE_TOKEN_MFA'] },
          setupKey: { type: 'string', description: 'Nur bei MFA_SETUP: Schlüssel für die Authenticator-App.' },
          setupUri: { type: 'string', description: 'Nur bei MFA_SETUP: otpauth-URI für den QR-Code.' },
        },
      },
      SessionState: {
        type: 'object',
        properties: {
          user: { allOf: [{ $ref: '#/components/schemas/SessionUser' }], nullable: true },
          expiresAt: { type: 'integer', nullable: true, description: 'Ablauf der Session in Millisekunden seit 1970.' },
          csrfToken: { type: 'string' },
          challenge: { $ref: '#/components/schemas/Challenge' },
        },
      },
      PlatformUser: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          displayName: { type: 'string' },
          platformRole: { type: 'string', example: 'admin' },
          status: { type: 'string', enum: ['active', 'suspended'] },
        },
      },
      ProjectSummary: {
        type: 'object',
        description: 'Zeile der Projektübersicht. Die Felder kommen direkt aus der Datenbank (snake_case).',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          description: { type: 'string', nullable: true },
          owner_user_id: { type: 'string', format: 'uuid' },
          created_by_user_id: { type: 'string', format: 'uuid' },
          updated_at: { type: 'string', format: 'date-time' },
          active_deployment_id: { type: 'string', format: 'uuid', nullable: true },
          slug: { type: 'string' },
          access_status: { type: 'string', example: 'enabled' },
          observed_runtime_state: { type: 'string' },
          mcp_connected_at: { type: 'string', format: 'date-time', nullable: true },
          latest_deployment_status: { type: 'string', nullable: true },
          latest_version: { type: 'integer', nullable: true },
          can_share: { type: 'boolean' },
          can_open: { type: 'boolean' },
          can_setup: { type: 'boolean' },
          is_ready: { type: 'boolean' },
          has_active_mcp_connection: { type: 'boolean' },
          setup_state: { $ref: '#/components/schemas/SetupState' },
        },
      },
      SetupState: {
        type: 'string',
        description: 'Abgeleiteter Projektzustand, nie aus dem Browser-Fortschritt.',
        enum: ['created', 'connected', 'disconnected', 'building', 'ready', 'failed'],
      },
      Collaborator: {
        type: 'object',
        properties: {
          project_id: { type: 'string', format: 'uuid' },
          user_id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          display_name: { type: 'string' },
          status: { type: 'string', enum: ['active', 'suspended'] },
          granted_at: { type: 'string', format: 'date-time' },
          is_owner: { type: 'boolean' },
        },
      },
      Deployment: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          status: { type: 'string', example: 'succeeded' },
          version: { type: 'integer' },
          startedAt: { type: 'string', format: 'date-time' },
          finishedAt: { type: 'string', format: 'date-time', nullable: true },
          imageDigest: { type: 'string', nullable: true },
          releaseId: { type: 'string', format: 'uuid', nullable: true },
        },
      },
      ReleaseReview: {
        type: 'object',
        description: 'Nur Metadaten. Das Archiv und die S3-Koordinaten bleiben auf dem Server.',
        properties: {
          id: { type: 'string', format: 'uuid' },
          status: { type: 'string', enum: ['approved'], description: 'Das Einreichen gilt als Freigabe, einen offenen Zustand gibt es nicht mehr.' },
          clientName: { type: 'string', nullable: true },
          sourceBytes: { type: 'integer' },
          sourceSha256: { type: 'string' },
          fileCount: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
          decidedAt: { type: 'string', format: 'date-time', description: 'Zeitpunkt der automatischen Freigabe beim Einreichen.' },
        },
      },
      ProjectDetail: {
        type: 'object',
        description: 'Der Projektbesitzer bekommt alle Felder, andere Nutzer nur die ersten fünf.',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          can_setup: { type: 'boolean' },
          can_open: { type: 'boolean' },
          is_ready: { type: 'boolean' },
          can_launch: { type: 'boolean' },
          app_url: { type: 'string', nullable: true, description: 'Address of the published app in production. Opening it requires sign-in and project access.' },
          can_preview: { type: 'boolean' },
          preview_url: { type: 'string', nullable: true },
          preview: { type: 'object', nullable: true, description: 'Newest finished version that is not published yet.' },
          setup: {
            type: 'object',
            properties: {
              state: { $ref: '#/components/schemas/SetupState' },
              connectedAt: { type: 'string', format: 'date-time', nullable: true },
              activeDeploymentId: { type: 'string', format: 'uuid', nullable: true },
              deployment: { type: 'object', nullable: true },
              updateFailed: { type: 'boolean' },
            },
          },
          details: {
            type: 'object',
            properties: {
              description: { type: 'string', nullable: true },
              createdAt: { type: 'string', format: 'date-time' },
              runtime: { type: 'string' },
              deployments: { type: 'array', items: { $ref: '#/components/schemas/Deployment' } },
              people: { type: 'array', items: { type: 'object' } },
              activity: { type: 'array', items: { type: 'object' } },
            },
          },
          releaseReview: { allOf: [{ $ref: '#/components/schemas/ReleaseReview' }], nullable: true },
          releaseBuild: { type: 'object', nullable: true, description: 'Build-Status, nur wenn Builds aktiviert sind.' },
          capabilities: {
            type: 'object',
            properties: {
              mcp: { type: 'boolean' },
              releaseReview: { type: 'boolean' },
              releaseBuild: { type: 'boolean' },
              automaticReleaseImage: { type: 'boolean' },
              publishing: { type: 'boolean' },
              appHosting: { type: 'boolean' },
            },
          },
        },
      },
    },
  },
}

const options = {
  definition,
  apis: [fileURLToPath(import.meta.url)],
}

export const openapiSpec = swaggerJsdoc(options)

/**
 * @openapi
 * /auth/session:
 *   get:
 *     tags: [Auth]
 *     summary: Aktuellen Sitzungszustand lesen
 *     description: >
 *       Liefert Nutzer, Ablaufzeit, offene Challenge und das CSRF-Token. Das Token wird für
 *       jede schreibende Anfrage benötigt. Ohne Anmeldung ist `user` null.
 *     responses:
 *       '200':
 *         description: Sitzungszustand.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SessionState'
 *
 * /me:
 *   get:
 *     tags: [Auth]
 *     summary: Angemeldeten Nutzer lesen
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Der verifizierte Nutzer.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   $ref: '#/components/schemas/SessionUser'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /auth/sign-in:
 *   post:
 *     tags: [Auth]
 *     summary: Mit E-Mail und Passwort anmelden
 *     description: >
 *       SRP-Anmeldung über Cognito. Je nach Konto kommt als Antwort eine Challenge
 *       (neues Passwort oder MFA), die über `POST /auth/challenge` beantwortet wird.
 *       Begrenzt auf 20 Versuche pro Minute.
 *     security:
 *       - csrfToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *     responses:
 *       '200':
 *         description: Angemeldet, oder eine Challenge ist offen.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SessionState'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /auth/challenge:
 *   post:
 *     tags: [Auth]
 *     summary: Offene Anmelde-Challenge beantworten
 *     description: >
 *       Bei `NEW_PASSWORD_REQUIRED` wird `password` gesendet, bei MFA (Einrichtung oder
 *       Anmeldung) der sechsstellige `code` der Authenticator-App.
 *     security:
 *       - csrfToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               password:
 *                 type: string
 *               code:
 *                 type: string
 *                 pattern: '^\d{6}$'
 *     responses:
 *       '200':
 *         description: Angemeldet, oder die nächste Challenge ist offen.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SessionState'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /auth/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Code zum Zurücksetzen des Passworts anfordern
 *     description: >
 *       Die Antwort ist immer gleich, egal ob das Konto existiert, damit niemand E-Mail-Adressen
 *       erraten kann.
 *     security:
 *       - csrfToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       '200':
 *         description: Sitzungszustand mit Hinweistext.
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SessionState'
 *                 - type: object
 *                   properties:
 *                     message:
 *                       type: string
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Passwort mit dem erhaltenen Code neu setzen
 *     description: Setzt voraus, dass zuvor `POST /auth/forgot-password` aufgerufen wurde.
 *     security:
 *       - csrfToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code, password]
 *             properties:
 *               code:
 *                 type: string
 *                 maxLength: 12
 *               password:
 *                 type: string
 *     responses:
 *       '200':
 *         description: Passwort gesetzt, der Nutzer muss sich neu anmelden.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SessionState'
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /auth/sign-up:
 *   post:
 *     tags: [Auth]
 *     summary: Registrierung (derzeit geschlossen)
 *     description: Antwortet immer mit 403. Neue Konten legt ein Administrator an.
 *     security:
 *       - csrfToken: []
 *     responses:
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /auth/sign-out:
 *   post:
 *     tags: [Auth]
 *     summary: Abmelden
 *     description: Löscht die Session. Das alte Cookie ist danach wertlos.
 *     security:
 *       - csrfToken: []
 *     responses:
 *       '200':
 *         description: Abgemeldet.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   nullable: true
 *                   example: null
 *                 challenge:
 *                   nullable: true
 *                   example: null
 *
 * /platform/me:
 *   get:
 *     tags: [Platform]
 *     summary: Profil des angemeldeten Nutzers
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Profil aus der Plattform-Datenbank.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/PlatformUser'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /platform/overview:
 *   get:
 *     tags: [Platform]
 *     summary: Eigene und freigegebene Projekte mit Mitwirkenden
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Projekte und Mitwirkende des Nutzers.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projects:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/ProjectSummary'
 *                 collaborators:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Collaborator'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /admin/users:
 *   get:
 *     tags: [Admin]
 *     summary: Nutzer auflisten (seitenweise)
 *     description: Nur für Plattform-Admins. Eine Seite hat höchstens 50 Einträge.
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - name: after
 *         in: query
 *         description: Cursor der vorigen Seite (`nextCursor`).
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       '200':
 *         description: Eine Seite Nutzer.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string, format: uuid }
 *                       email: { type: string, format: email }
 *                       display_name: { type: string }
 *                       platform_role: { type: string }
 *                       status: { type: string, enum: [active, suspended] }
 *                       created_at: { type: string, format: date-time }
 *                 nextCursor:
 *                   type: string
 *                   format: uuid
 *                   nullable: true
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /admin/projects:
 *   get:
 *     tags: [Admin]
 *     summary: Projekte auflisten (seitenweise)
 *     description: Nur für Plattform-Admins. Enthält bewusst keine Kundeninhalte.
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - name: after
 *         in: query
 *         description: Cursor der vorigen Seite (`nextCursor`).
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       '200':
 *         description: Eine Seite Projekte.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string, format: uuid }
 *                       name: { type: string }
 *                       updated_at: { type: string, format: date-time }
 *                       active_deployment_id: { type: string, format: uuid, nullable: true }
 *                       access_status: { type: string }
 *                       desired_runtime_state: { type: string }
 *                       observed_runtime_state: { type: string }
 *                       deletion_status:
 *                         type: string
 *                         nullable: true
 *                         enum: [queued, running, failed, done]
 *                         description: Stand des Abbaus, solange das Projekt gelöscht wird.
 *                       deletion_error: { type: string, nullable: true }
 *                 nextCursor:
 *                   type: string
 *                   format: uuid
 *                   nullable: true
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /admin/users/{id}/status:
 *   patch:
 *     tags: [Admin]
 *     summary: Nutzer sperren oder wieder aktivieren
 *     description: Nur für Plattform-Admins. Das eigene Konto lässt sich hier nicht sperren.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [active, suspended]
 *     responses:
 *       '200':
 *         description: Neuer Status.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                   format: uuid
 *                 status:
 *                   type: string
 *                   enum: [active, suspended]
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /admin/projects/{id}/deletion/retry:
 *   post:
 *     tags: [Admin]
 *     summary: Gescheiterten Abbau eines Projekts erneut starten
 *     description: >
 *       Nur für Plattform-Admins. Wenn der Abbau der AWS-Ressourcen nach mehreren Versuchen
 *       scheitert, bleibt das Projekt gesperrt und der Fehler sichtbar. Dieser Aufruf startet den Abbau neu.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     responses:
 *       '200':
 *         description: Der Abbau läuft wieder.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectId:
 *                   type: string
 *                   format: uuid
 *                 status:
 *                   type: string
 *                   enum: [deleting]
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /admin/projects/{id}/stop:
 *   post:
 *     tags: [Admin]
 *     summary: Projekt sperren und stoppen
 *     description: >
 *       Nur für Plattform-Admins. Setzt den Zugriff auf `blocked` und den Soll-Zustand auf
 *       `stopped`. Mit demselben `Idempotency-Key` liefert ein Wiederholungsaufruf dieselbe
 *       Operation zurück.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - name: Idempotency-Key
 *         in: header
 *         required: true
 *         description: 16 bis 100 Zeichen aus Buchstaben, Ziffern, `-` und `_`.
 *         schema:
 *           type: string
 *           pattern: '^[a-zA-Z0-9_-]{16,100}$'
 *     responses:
 *       '200':
 *         description: Die angelegte (oder bereits vorhandene) Operation.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 operationId:
 *                   type: string
 *                   format: uuid
 *                 status:
 *                   type: string
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /projects:
 *   post:
 *     tags: [Projects]
 *     summary: Projekt anlegen
 *     description: Der Ersteller wird Owner und bekommt automatisch Zugriff.
 *     security:
 *       - csrfToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 100
 *               description:
 *                 type: string
 *                 maxLength: 500
 *     responses:
 *       '200':
 *         description: Das neue Projekt.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                   format: uuid
 *                 name:
 *                   type: string
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /projects/{id}:
 *   get:
 *     tags: [Projects]
 *     summary: Projekt ansehen
 *     description: >
 *       Der Owner bekommt zusätzlich Setup, Details, Verbindungen und Release-Stand.
 *       Andere Nutzer mit Zugriff sehen nur die Grunddaten. Plattform-Admins öffnen jedes Projekt, sehen aber
 *       nur Metadaten. Ein Projekt im Abbau liefert den Stand unter `deletion`.
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     responses:
 *       '200':
 *         description: Projektdaten.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ProjectDetail'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 *   delete:
 *     tags: [Projects]
 *     summary: Projekt endgültig löschen
 *     description: >
 *       Der Owner oder ein Plattform-Admin. Das Projekt wird sofort gesperrt und ist für niemanden mehr
 *       erreichbar. Danach löscht der Worker alle AWS-Ressourcen des Projekts (Funktion, Images, Logs,
 *       Rollen, gespeicherte Releases) und erst dann die Datenbankzeilen. Das lässt sich nicht
 *       rückgängig machen. Das Audit-Protokoll bleibt erhalten. Der Aufruf kehrt zurück, sobald das
 *       Projekt gesperrt ist; der Abbau läuft im Hintergrund.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [confirmName]
 *             properties:
 *               confirmName:
 *                 type: string
 *                 description: Der genaue Projektname als Bestätigung.
 *     responses:
 *       '202':
 *         description: Das Projekt ist gesperrt, der Abbau ist eingeplant. Ob er fertig ist, zeigt `GET /projects/{id}/deletion`.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectId:
 *                   type: string
 *                   format: uuid
 *                 status:
 *                   type: string
 *                   enum: [deleting]
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /projects/{id}/deletion:
 *   get:
 *     tags: [Projects]
 *     summary: Stand des Abbaus eines Projekts
 *     description: >
 *       Für den Auftraggeber, den Owner und Plattform-Admins. Solange AWS-Ressourcen übrig sein können,
 *       antwortet der Aufruf mit 200 und dem Stand. Erst wenn alles in AWS gelöscht und das Projekt aus
 *       der Datenbank entfernt ist, antwortet er mit 204. Die Oberfläche blendet das Projekt erst dann aus.
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     responses:
 *       '200':
 *         description: Der Abbau läuft noch oder ist gescheitert.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [queued, running, failed]
 *                 attemptCount:
 *                   type: integer
 *                 lastError:
 *                   type: string
 *                   nullable: true
 *                 nextAttemptAt:
 *                   type: string
 *                   format: date-time
 *       '204':
 *         description: Das Projekt ist vollständig gelöscht.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *
 * /projects/{id}/setup:
 *   get:
 *     tags: [Projects]
 *     summary: Setup-Ansicht des Projekts (nur Owner)
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     responses:
 *       '200':
 *         description: Wie `GET /projects/{id}`, aber nur für den Owner erlaubt.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ProjectDetail'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /projects/{id}/access:
 *   get:
 *     tags: [Projects]
 *     summary: Prüfen, ob der Nutzer das Projekt öffnen darf
 *     security:
 *       - sessionCookie: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     responses:
 *       '200':
 *         description: Zugriff erlaubt.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectId:
 *                   type: string
 *                   format: uuid
 *                 allowed:
 *                   type: boolean
 *                   example: true
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /projects/{id}/grants:
 *   post:
 *     tags: [Projects]
 *     summary: Projekt für eine Person freigeben
 *     description: Nur der Owner. Die Person muss bereits ein aktives Plattform-Konto haben.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       '200':
 *         description: Freigabe erteilt. `alreadyGranted` ist true, wenn sie schon bestand.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectId:
 *                   type: string
 *                   format: uuid
 *                 userId:
 *                   type: string
 *                   format: uuid
 *                 granted:
 *                   type: boolean
 *                 alreadyGranted:
 *                   type: boolean
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /projects/{id}/grants/{userId}/revoke:
 *   post:
 *     tags: [Projects]
 *     summary: Freigabe entziehen
 *     description: Nur der Owner. Der Owner selbst kann seinen Zugriff nicht entfernen.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/UserId'
 *     responses:
 *       '200':
 *         description: Freigabe entzogen.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectId:
 *                   type: string
 *                   format: uuid
 *                 userId:
 *                   type: string
 *                   format: uuid
 *                 revoked:
 *                   type: boolean
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /projects/{id}/deployments/{deploymentId}/publish:
 *   post:
 *     tags: [Projects]
 *     summary: Vorschau veröffentlichen
 *     description: Schaltet die neueste fertige Version live. Nur für den Owner.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - in: path
 *         name: deploymentId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       '200':
 *         description: Die Version ist live.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 version:
 *                   type: integer
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /projects/{id}/launch:
 *   post:
 *     tags: [Projects]
 *     summary: Einmal-Ticket zum Öffnen der App ausgeben
 *     description: >
 *       Gibt ein einmaliges Ticket für das App-Gateway aus. Ohne deploymentId öffnet es die
 *       veröffentlichte Version. Mit deploymentId öffnet es die Vorschau genau dieser Version,
 *       das darf nur der Owner.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               deploymentId:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       '200':
 *         description: Ticket und Adresse zum Öffnen der App.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ticket:
 *                   type: string
 *                 url:
 *                   type: string
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *
 * /agent:
 *   get:
 *     tags: [Agent Sign-in]
 *     summary: Anleitung für Agenten als Markdown
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *
 * /oauth/.well-known/oauth-protected-resource:
 *   get:
 *     tags: [Agent Sign-in]
 *     summary: Metadaten der geschützten Ressource (RFC 9728)
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *
 * /oauth/.well-known/oauth-authorization-server:
 *   get:
 *     tags: [Agent Sign-in]
 *     summary: Metadaten des Anmeldeservers (RFC 8414)
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *
 * /oauth/register:
 *   post:
 *     tags: [Agent Sign-in]
 *     summary: Öffentlichen Client registrieren (Dynamic Client Registration)
 *     security:
 *       - {}
 *     responses:
 *       '201':
 *         description: Client angelegt.
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *
 * /oauth/authorize:
 *   get:
 *     tags: [Agent Sign-in]
 *     summary: Anmeldeanfrage prüfen und zur Zustimmungsseite leiten
 *     security:
 *       - {}
 *     responses:
 *       '302':
 *         description: Weiter zur Zustimmungsseite.
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *
 * /oauth/token:
 *   post:
 *     tags: [Agent Sign-in]
 *     summary: Code oder Refresh-Token gegen Tokens tauschen
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *
 * /oauth/revoke:
 *   post:
 *     tags: [Agent Sign-in]
 *     summary: Zugang mit einem seiner Tokens beenden
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *
 * /agent-login:
 *   post:
 *     tags: [Agent Sign-in]
 *     summary: Login-Ticket und Link für den Nutzer erzeugen
 *     security:
 *       - {}
 *     responses:
 *       '201':
 *         description: Ticket, Link und Vergleichscode.
 *
 * /agent-login/check:
 *   post:
 *     tags: [Agent Sign-in]
 *     summary: Stand eines Tickets abfragen, Tokens gibt es genau einmal
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *
 * /connect/authorization:
 *   get:
 *     tags: [Agent Access]
 *     summary: Angaben für die Zustimmungsseite
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *   post:
 *     tags: [Agent Access]
 *     summary: Zugriff erlauben oder ablehnen
 *     security:
 *       - csrfToken: []
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /connect/login-request:
 *   get:
 *     tags: [Agent Access]
 *     summary: Angaben zu einem Login-Link
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *   post:
 *     tags: [Agent Access]
 *     summary: Login-Link bestätigen oder ablehnen
 *     security:
 *       - csrfToken: []
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /connect/agents:
 *   get:
 *     tags: [Agent Access]
 *     summary: Verbundene Agenten auflisten
 *     security:
 *       - sessionCookie: []
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /connect/agents/{id}/revoke:
 *   post:
 *     tags: [Agent Access]
 *     summary: Einen Agenten trennen
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       '200':
 *         description: Erfolgreich.
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *
 * /releases/publish.mjs:
 *   get:
 *     tags: [Releases]
 *     summary: Publish-Skript für den Ein-Befehl-Upload
 *     description: >
 *       Öffentlich, ohne Sitzung. Ein abhängigkeitsfreies Node-Skript, das die App packt,
 *       den Einmalschlüssel einlöst, das ZIP nach S3 lädt und das Release einreicht. Es
 *       trägt die Adresse der Plattform als Vorgabe. Das Einreichen gilt als Freigabe, Build
 *       und Veröffentlichung folgen automatisch. Die Route fehlt ohne Quell-Bucket.
 *     security:
 *       - {}
 *     responses:
 *       '200':
 *         description: Der JavaScript-Quelltext des Skripts.
 *         content:
 *           text/javascript:
 *             schema:
 *               type: string
 *
 * /projects/{id}/releases/{releaseId}/build:
 *   post:
 *     tags: [Releases]
 *     summary: Build für einen freigegebenen Release starten (nur außerhalb Produktion)
 *     description: >
 *       Nur der Owner. Startet CodeBuild. Die Route existiert nur außerhalb von Produktion
 *       und nur, wenn Bucket und CodeBuild-Projekt konfiguriert sind.
 *     security:
 *       - csrfToken: []
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/ReleaseId'
 *     responses:
 *       '200':
 *         description: Build-Status.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '409':
 *         $ref: '#/components/responses/Conflict'
 *
 * /waitlist:
 *   post:
 *     tags: [Waitlist]
 *     summary: Auf die Warteliste eintragen
 *     description: >
 *       Öffentlich, ohne Anmeldung. Neue Adressen bekommen eine Bestätigungsmail, bereits
 *       eingetragene nicht. Begrenzt auf 5 Aufrufe pro Stunde.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, source]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               source:
 *                 type: string
 *                 description: Formular, über das die Anmeldung kam.
 *                 enum: [hero, footer]
 *     responses:
 *       '200':
 *         description: Eingetragen.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /contact:
 *   post:
 *     tags: [Contact]
 *     summary: Send a contact request to eli Cloud
 *     description: >
 *       Public, with session CSRF token and matching Origin. Sends one email to the
 *       fixed platform recipient with the visitor as Reply-To. Returns success only
 *       after SES accepts the message. Limited to five attempts per hour and IP
 *       per backend instance. A personalized receipt email is sent after owner delivery.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstName, lastName, email, topic, message]
 *             properties:
 *               firstName:
 *                 type: string
 *                 maxLength: 80
 *               lastName:
 *                 type: string
 *                 maxLength: 80
 *               email:
 *                 type: string
 *                 format: email
 *                 maxLength: 256
 *               company:
 *                 type: string
 *                 maxLength: 120
 *               topic:
 *                 type: string
 *                 enum: [general, enterprise, demo, support]
 *               message:
 *                 type: string
 *                 maxLength: 2000
 *               source:
 *                 type: string
 *                 enum: [direct, footer, pricing, enterprise]
 *               website:
 *                 type: string
 *                 description: Honeypot; must be empty.
 *     responses:
 *       '200':
 *         description: Email accepted by SES.
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '403':
 *         $ref: '#/components/responses/Forbidden'
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *       '503':
 *         description: Email is not configured or sending failed. No success is reported.
 *
 * /mcp:
 *   post:
 *     tags: [Remote MCP]
 *     summary: MCP-Nachricht senden (JSON-RPC 2.0, Streamable HTTP)
 *     description: >
 *       Zustandsloser MCP-Endpunkt für Coding-Agenten (in Produktion `mcp.eli-cloud.com`).
 *       Pro Anfrage entsteht ein frischer Server, die Antwort ist ein einzelnes JSON-Objekt
 *       ohne Streaming. Der Client muss `Accept: application/json, text/event-stream`
 *       senden, sonst folgt 406. Der Server hat 12 Sekunden Zeit, der Body ist auf 256 kB
 *       begrenzt, erlaubt sind 240 Anfragen pro Minute.
 *
 *       **Tools:** `account_get_status`, `project_list`, `project_create`,
 *       `project_get_status`, `project_get_requirements`, `deploy` und
 *       `release_get_status` (die letzten beiden nur mit konfiguriertem Quell-Bucket).
 *
 *       **Resources:** `ssc://schemas/openapi/v1`, `ssc://guides/agent`,
 *       `ssc://requirements/app/v1` und `ssc://tools/publish.mjs`.
 *
 *       Ohne gültiges Token antwortet der Server mit 401 und nennt im Header
 *       `WWW-Authenticate` die OAuth-Metadaten. Die genauen Verträge stehen in
 *       `docs/mcp-contract.md`.
 *     security:
 *       - agentToken: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [jsonrpc, method]
 *             properties:
 *               jsonrpc:
 *                 type: string
 *                 enum: ['2.0']
 *               id:
 *                 oneOf:
 *                   - type: string
 *                   - type: integer
 *               method:
 *                 type: string
 *                 example: tools/call
 *               params:
 *                 type: object
 *           example:
 *             jsonrpc: '2.0'
 *             id: 1
 *             method: tools/list
 *     responses:
 *       '200':
 *         description: JSON-RPC-Antwort.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       '401':
 *         description: Token fehlt, ist abgelaufen oder widerrufen.
 *       '405':
 *         description: Nur POST ist erlaubt.
 *       '406':
 *         description: Der Client hat den `Accept`-Header nicht gesetzt.
 *       '429':
 *         $ref: '#/components/responses/TooManyRequests'
 *
 * /openapi.json:
 *   get:
 *     tags: [Docs]
 *     summary: Diese Spezifikation als JSON (nur lokale Entwicklung)
 *     description: |
 *       Gibt es nur außerhalb der Produktion; dort antwortet die Route mit 404. Dieselbe
 *       Spec ist mit Anmeldung als MCP-Resource `ssc://schemas/openapi/v1` lesbar.
 *     responses:
 *       '200':
 *         description: OpenAPI-3-Dokument.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 */
