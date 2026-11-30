# Remote MCP and agent sign-in contract

The platform hosts one MCP server over Streamable HTTP at `POST /api/mcp`
(`https://mcp.eli-cloud.com/mcp` in production, routed by `workers/entry.js` and set with
`SSC_MCP_URL`). Agents act with the signed-in user's account. There are no project keys.
Nothing runs on the user's machine except the coding agent and the platform's script.

## Owner flow

1. The owner copies one short message:
   `fetch https://eli-cloud.com/agent to get me set up with eli Cloud`. For an existing app the
   message also names the project and its id.
2. `GET /agent` returns Markdown instructions (`mcp/agent-guide.md`): add the MCP server,
   download the script, sign in, create or link a project, deploy, report.
3. The user approves the sign-in once in the browser. The agent then creates the project
   itself, and every upload stays a preview until the owner publishes it.

## Sign-in

Both ways end in one row of `agent_tokens` (`backend/agentAuth.mjs`): an access token
(`at_…`, 1 hour) and a refresh token (`rt_…`, 90 days, replaced on every use). Only SHA-256
hashes are stored. Replacing a used refresh token again after 30 seconds revokes the whole
grant. The owner sees and removes every grant under Settings → Connected AI tools.

### OAuth 2.1 (MCP clients)

| Route | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource[/…]` | resource metadata (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` | server metadata (RFC 8414) |
| `POST /api/oauth/register` | dynamic client registration, public clients only |
| `GET /api/oauth/authorize` | checks the request, redirects to `/connect/authorize` |
| `POST /api/oauth/token` | `authorization_code` with PKCE S256, `refresh_token` |
| `POST /api/oauth/revoke` | ends a grant |

Redirect addresses must be HTTPS or loopback; only a loopback port may differ from the
registration. Codes are single-use and valid for 60 seconds. The consent page calls
`/api/connect/authorization` with the browser session and CSRF token.

### Ticket sign-in (the script, first run)

A newly added MCP server usually loads only after the client restarts, so the first deploy
uses the script. `POST /api/agent-login` returns a ticket, a link and a comparison code. The
link carries a different value than the ticket, so seeing the link does not give access to
the tokens. The user approves on `/connect/approve`; `POST /api/agent-login/check` hands the
tokens out exactly once. Requests expire after 10 minutes. The script stores them in
`~/.config/eli-cloud/credentials.json` (mode 0600).

## Authentication of MCP requests

Every request needs `Authorization: Bearer at_…`. Without a valid token the server answers
`401` with `WWW-Authenticate: Bearer … resource_metadata="…"`, which makes the client start
the OAuth flow. Account status is rechecked on every request, project ownership on every
tool that takes a `projectId`.

Rate limiting counts per token hash (240/min); requests without a token fall back to the
client address, which is the Cloudflare edge address behind the proxy and therefore shared —
a politeness guard, not a security control.

## Transport

Stateless: `sessionIdGenerator: undefined`, a fresh `McpServer` and transport
per request, closed afterwards. Every response is one buffered JSON object
(`enableJsonResponse`). API Gateway cannot deliver streams and the Lambda
adapter throws on chunked responses, so Server-Sent Events are not available.
Consequences:

- Only `POST` reaches the transport. `GET` would open an endless event stream and hang the
  Lambda invocation to its timeout; like `DELETE` it answers 405. No session id exists.
- Clients must send `Accept: application/json, text/event-stream`; otherwise
  the transport answers 406. Codex and Claude Code do.
- No server-to-client messages (progress, logging, sampling) are possible.
- A request that exceeds 12 seconds returns a JSON-RPC error instead of a
  Lambda timeout without a body.
- Error responses never use `id: null` (invalid under the SDK's own schema);
  they echo the original request id when the body parsed far enough to have
  one, and omit the field otherwise.

Request bodies are limited to 256 kB. The endpoint is mounted before the
session middleware, so it creates no `platform_sessions` rows and sets no
cookies.

## Tools and resources

The catalog below comes from `mcp/tools.json` and `mcp/resources.json`. Each entry names a
code-side handler or provider in `backend/mcpServer.mjs`; the zod input schema for a tool
stays in the code, since the SDK requires zod and rejects plain JSON Schema.

- account_get_status({}): the signed-in account and tool.
- project_list({}): the user's own projects with id, state and project page.
- project_create({name}): a new private project.
- project_get_status({projectId}): state of one owned project.
- project_get_requirements({}): versioned app contract and capability limits.
- deploy({projectId}): returns one shell command with a publish token that is valid for
  10 minutes. The command downloads the script and runs it; the script packs the app and
  uploads a preview. The owner publishes it on the project page.
- release_get_status({projectId}): read-only. Reports the current release's build and
  deployment together with a plain-text `nextStep`. One call is enough; the project page
  shows the progress, so agents do not poll.
- ssc://guides/agent: the same guide as `GET /agent`.
- ssc://schemas/openapi/v1: the platform's OpenAPI 3 spec (`application/json`), built from
  `backend/openapi.mjs`; the same document as `GET /api/openapi.json`, which exists only in
  local development.
- ssc://requirements/app/v1: the app requirements.
- ssc://tools/publish.mjs: the dependency-free script (also served publicly as
  `/api/releases/eli.mjs`), only when uploads are configured.

The upload tools and the packing script exist only when
`SSC_RELEASE_SOURCE_BUCKET` is configured; `project_get_requirements`'s
`availability.releaseReview` reports this truthfully.

## Prompts

The server also offers MCP prompts (`prompts/list`, `prompts/get`), defined in
`mcp/prompts.json` so the short input a person types in an AI client expands into the right
guided instructions for that operation:

- prepare_app: the requirements → local build/test checklist.
- submit_release: find or create the project and deploy; offered only when uploads are
  available.

`mcp/prompts.json` also holds the server's `instructions` text (shown to the client at
`initialize`), so the prompts and the server instructions never drift apart.

## Release upload

`GET /api/releases/publish.mjs` serves one dependency-free Node script
(`mcp/publish.mjs`), public and without a session, only when uploads are
configured. It carries the platform address as its default (the server replaces
the `__SSC_SERVER_ORIGIN__` placeholder with `APP_ORIGIN`); `--url` overrides it
for local development. The same text is the MCP resource
`ssc://tools/publish.mjs`.

A connected agent calls `deploy` and runs the returned command:
`node publish.mjs <app folder> --token <token> [--static <folder>]`. Without an MCP
connection, `node publish.mjs <one-time key> [app folder]` connects, calls the same tool
and continues in the same way.

### Publish token

The script never receives the MCP session id. `deploy` issues a separate random token
(`dt_…`), stored only as a hash in `mcp_deploy_tokens`, bound to the agent's grant and one project, valid for
10 minutes and rejected by the MCP endpoint itself. Revoking the grant ends it. Every
call re-checks owner, account and project status. The token appears in the command and so
in the shell history; it only allows publishing to this one project.

### HTTP interface of the script

All routes live under `/api/deploys` and require `Authorization: Bearer <token>`:

| Route | Purpose |
|---|---|
| `POST /upload` | presigned PUT link for a release ZIP |
| `POST /submit {uploadId}` | check the ZIP, store it, queue the release |
| `POST /static/prepare {files}` | upload links for the contents the platform does not have |
| `POST /static/finish {files}` | activate the static version |
| `GET /status` | state of the current release |

### Three ways to publish

The script picks the fastest way that is safe for the app (details in
`docs/app-runtime-v1.md`):

- **static**: files only. Path, SHA-256 and size of each file are sent; only missing
  contents are uploaded to `projects/<id>/blobs/<sha256>`, with the checksum signed into
  the upload link. `finish` creates release and deployment and activates it in one
  transaction. An open build job becomes `superseded`. Unchanged files change nothing.
- **zip**: a Node server without a build. The script installs production dependencies on
  the user's machine (`npm ci --omit=dev --ignore-scripts`) and uploads them with the
  source (at most 20 MiB). The worker only repacks the archive, never runs app code.
- **image**: everything else, built by CodeBuild (at most 5 MiB, 1000 files, no
  `node_modules`).

The server decides between zip and image itself (`backend/buildPath.mjs`) and re-applies
all path rules and limits; the script's choice is not trusted.

**There is no approval step for the upload**, only for publishing the finished preview
(docs/app-runtime-v1.md). `ReleaseReviews.submit` inserts the release as
`approved` and, where the pipeline is configured, calls `enqueueReleaseJob` in the same
transaction (outbox); an older open job of the project becomes `superseded`. Uploading the
same source again returns the existing release, unless its job failed or died. If the reply
to `submit` is lost, the script compares the checksum in `/status` before reporting an error.

The bucket needs versioning enabled. IAM rights are listed in `terraform/iam.tf.json`.

## UI and verification

Only owners receive setup data. Members may use a ready, shared app, but see neither setup
nor connected tools. A project counts as connected once an agent uploaded to it and the owner
still has an active grant.

Checks: `npm run test:auth` (includes `backend/mcpServer.test.mjs`,
`backend/oauthRoutes.test.mjs` and `mcp/publish.test.mjs`), `npm run test:mcp`,
`npm run test:fast-deploy`, `e2e/platform.spec.ts`.
Manual: `claude mcp add --transport http eli-local http://127.0.0.1:5173/api/mcp` followed by
`claude mcp login eli-local`, or `codex mcp add eli-local --url …` and
`codex mcp login eli-local`.
