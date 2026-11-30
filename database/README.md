# Local PostgreSQL platform schema

Run from the repository root (Python 3, Node and PostgreSQL `psql` required):

```sh
python3 database/manage.py migrate       # applies missing numbered migrations
python3 database/manage.py test          # real constraints; fixtures roll back
python3 database/manage.py test-isolated # all migrations + tests in disposable schema
python3 database/manage.py verify        # migration history and validation
npm run test:authorization               # PostgreSQL + HTTP permission tests
node --env-file=.env.local database/tests/migration.mjs # populated 001 -> 002
```

The tool reads `DATABASE_URL` from the environment or ignored `.env.local`.
Credentials go through the psql environment, never command arguments. Remote
connections default to `verify-full`; loopback development explicitly disables
SSL. `PSQL` can select a different psql executable.

Migration 001 is immutable history of the original team model. Migration 002
replaces active workspace permissions with direct project ownership and grants.
It removes `projects.workspace_id` and introduces `projects_owner_fk -> users.id`.
Owner grants are created automatically for new/transferred projects, backfilled
for existing projects, and protected against revocation by deferred checks.
Grant changes serialize on the parent project; concurrent transactions may need
retry (the backend already retries serialization errors/deadlocks).

Active domain tables: `users`, `projects`, `project_grants`, `audit_events`,
`deployments`, `project_operations`. `schema_migrations` is technical history.
`projects.owner_user_id` is the sole management authority; `project_grants`
contains the personal use permissions with composite PK `(project_id,user_id)`.
No separate persisted owner/member/outsider global roles are needed.

Legacy tables are retained read-only: `legacy_workspaces`,
`legacy_workspace_memberships`, `legacy_project_workspaces`. The latter is an ID
snapshot, not a live relationship. Audit workspace references retain their FK to
the renamed historical table; new events leave that field NULL. Old team admin
roles confer no permissions. Projects formerly behind a suspended workspace
are migrated to blocked, with an audit event. No customer data is deleted.

The local migration was preceded by a private custom-format pg_dump in ignored
`.data/database-backups/`. A private pre-migration snapshot verified exact
preservation of users, project fields (except removed workspace_id), grants and
audit. Backups contain private information and must never be committed.

A failed 002 rolls back its entire transaction. After a successful migration,
rolling back requires restoring the backup with the matching previous code into
a separate database first, then switching the connection; do not blindly replay
001 or apply partial manual DDL. There is no automatic destructive down migration.

FKs restrict deletion of referenced records, including archived references.
Archiving a project alone does not make its owner physically deletable. Account
anonymization/deletion, production backup policy and ownership transfer API remain
separate work. Audit is append-only through ordinary SQL, but the local database
owner can alter triggers. Production needs a restricted runtime role separate
from the migration owner.

See `docs/data-model/` for draw.io, column metadata and exact FK tuples;
`docs/permissions.md` for approved rights; `docs/server-authorization.md` for the
implemented backend. No password, Cognito token or MFA secret is stored here.

Migration 003 adds nullable `projects.mcp_connected_at` without marking existing
projects connected. Member opening requires the verified connection timestamp
and a successful active deployment. The timestamp has no browser setter; a future
trusted MCP handshake must write it. Owner setup is a separate protected API;
sharing does not require readiness. See section 3.9 of the authorization notes.

### Local release upload

Apply all migrations and restart the local backend. In the app folder, use the project's **Copy publish message** and paste it into the AI client: it follows `/agent` and runs the script (`mcp/publish.mjs`, served at `/api/releases/eli.mjs`). The upload stores a source ZIP and its SHA-256 digest. Submitting is the owner's approval, there is no decision step in the platform.

With no `SSC_RELEASE_SOURCE_BUCKET` set, the ZIP is stored in local PostgreSQL. To use AWS for source storage, configure a private S3 bucket in `SSC_AWS_REGION` with versioning enabled and give the backend's AWS identity `s3:PutObject` on its release prefix. The backend saves the S3 object version alongside the digest. The archive limit is 5 MiB compressed. The release is stored as `approved` right away; without the pipeline below, deployment is left to the next stage.

### Automatic build and deployment

Apply migrations up to `020_agent_login`. The backend refuses to start on an older schema.

Submitting a release writes the (already approved) release and a row in `release_jobs` in one
transaction (the outbox). The job then runs through five steps, one message per step: `ensure_resources`,
`start_build`, `await_build`, `publish_version`, `activate_alias`. Production sends a message to
SQS and the release worker Lambda (`backend/worker.handler`) handles it. Locally there is no queue:
the loop in `backend/index.mjs` reads due jobs from the table and calls the same worker code.

The pipeline is on when all of these are set (`backend/config.mjs`, `releasePipeline`):

| Variable | Meaning |
|---|---|
| `SSC_RELEASE_SOURCE_BUCKET` | Private, versioned S3 bucket with the release ZIPs |
| `SSC_CODEBUILD_PROJECT` | The shared CodeBuild project. Every build runs with the build role of its project |
| `SSC_APP_BOUNDARY_ARN`, `SSC_BUILD_BOUNDARY_ARN` | Permissions boundaries every created role must carry (`terraform/iam.tf.json`) |
| `SSC_RELEASE_QUEUE_URL` | SQS FIFO queue. Leave unset locally |
| `SSC_CODEBUILD_PROJECT_ID` | Optional. If set, only this project may build (staged rollout) |
| `SSC_APP_RESERVED_CONCURRENCY`, `SSC_APP_LOG_RETENTION_DAYS`, `SSC_WORKER_LEASE_SECONDS` | Optional limits |

For each project the worker creates, idempotently: an execution role `ssc-app-<id>` and a build role
`ssc-build-<id>` (both under their boundary), a private ECR repository `ssc/app/<id>` with immutable
tags and a pull policy for exactly one function, a log group, the Lambda function `ssc-app-<id>`
(container image, deployed by digest, no VPC, no Function URL) and the alias `live`.

The identity that runs the worker locally needs the permissions in `terraform/iam.tf.json`
(`data.aws_iam_policy_document.worker`). Use a dedicated test account. The CodeBuild project itself
needs a Linux image with Docker and Buildx and `privileged_mode`. App build and start commands run
only inside the container; the Docker daemon is used only by the platform buildspec
(`backend/releaseImage.mjs`). The build reports the image digest, and the worker deploys by that
digest, never by tag. Only HTTP 200 from the health path switches the alias and the project's active
deployment. A failed health check leaves the previous version live. **Roll back** switches the alias
and the active deployment to the previous successful version without building.

Locally, `npm run test:release` runs the whole path against PostgreSQL with in-memory AWS fakes.
Browser access to a published app goes through the app gateway (`backend/appGateway.mjs`). In production it
needs `SSC_APP_DOMAIN`, see "Open published apps" in the root README.

## Local app sharing

Run `npm run dev` with the platform at `http://127.0.0.1:5173`. With a configured
`SSC_RELEASE_LAMBDA_ARN` and `SSC_CODEBUILD_PROJECT_ID`, the backend starts a loopback-only
app gateway at `http://ssc-app.localhost:5180`. The development AWS profile needs
`lambda:InvokeFunction` on the numbered versions of the private function.

Use **Share** to grant an existing account access and copy the local share link. Open it in
another browser profile on the same computer, sign in as that account, and choose **Open app**.
Revoke the grant from the owner profile and reload the app in the recipient profile to verify
access is denied. The gateway rechecks both the platform session and current grant on every
request. It supports GET and HEAD for the local test app. The launch ticket and platform session
are kept out of the URL and Lambda request.
