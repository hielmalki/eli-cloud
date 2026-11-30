# Project setup UI

The owner sees Created, Connected, Building, Ready or Failed. The backend derives these from PostgreSQL; the browser never writes a state directly.

- `POST /api/projects` saves the name with the authenticated user as owner/creator. The existing database trigger creates the owner grant; creation and audit are in one transaction. The browser opens the new project by its returned ID.
- `GET /api/projects/:id` returns owner-only `setup` data. A latest queued/building/deploying deployment means Building. Otherwise verified readiness means Ready, an unsuccessful first publication means Failed, a recorded handshake means Connected, and no handshake means Created.
- Readiness still requires a confirmed MCP connection and a successful active deployment belonging to the same project. A successful candidate that is not active cannot produce Ready.
- A failed update retains Ready when an older successful deployment is active. Its failure appears separately. Building an update likewise retains the active deployment reference.
- The setup page refreshes every five seconds while visible, on returning to the tab, and on request. Authorization/load failures clear displayed project details. The existing server policies prevent members/admin-only users seeing owner instructions.

The frontend uses existing typography, colours, cards and buttons. Codex is the initial supported instruction flow; prompts include the project ID and approval before publication, using a real, owner-issued one-time secret. Project status appears in the list too.

MCP connection keys and verified handshakes are implemented. There is no user-controlled “mark connected” endpoint and no simulated progress. Live projects require a verified handshake before Connected. Other states have automated fixture coverage; tests do not modify real project readiness.

Build and deployment (CodeBuild, the release image, the Lambda publish/health-check step) run in
the release worker (`backend/releaseWorker.mjs`) once `releasePipeline` is configured: bucket,
CodeBuild project and both permissions boundaries (`backend/config.mjs`). Approving a release
queues a job in the same transaction (`release_jobs`); the worker then prepares the app's AWS
resources, builds the image, publishes a Lambda version and switches the alias `live` only after
the health call returned 200. In production the worker is its own Lambda fed by SQS; locally the
loop in `backend/index.mjs` calls the same code. Without the pipeline configuration a release stops
at the owner's decision, and the Publish card says so instead of implying a build is starting.
`SSC_CODEBUILD_PROJECT_ID`, if set, limits the pipeline to that one project (staged rollout).
Browser access to a published app in production is separate and not built yet. An agent that submitted the release can read
that same state at any time with the MCP tool `release_get_status`, instead of only through this
UI — see `docs/mcp-contract.md`.

Files: `backend/projectLifecycle.mjs`, `backend/platform.mjs`, `backend/releaseProgress.mjs`, `src/pages/projects/SetupView.tsx`, `src/pages/platform/ProjectSetup.tsx`, `src/pages/projects/CreateProject.tsx`.

Owner-only connection prompts and reconnection layout are specified in `docs/mcp-contract.md`.

The owner progress bar has four steps: Project, Code, Publish, Live (`src/pages/projects/SetupView.tsx`).
A currently connected project opens the Code step with a copyable preparation-only prompt.
An expired/revoked connection returns to that step; Live is retained for published apps.
Copying a prompt never marks preparation or deployment as complete. Upload is not advertised
before implementation.
