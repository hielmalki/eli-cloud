# App contract v1

The machine-readable authority is mcp/app-requirements.json. There is no manifest:
the platform takes the uploaded app folder as it is and works out how to build it.

## How an app is published

The agent calls the MCP tool `deploy` and runs one command. The publish script chooses:

| Way | When | What happens |
|---|---|---|
| static | `--static <folder>`; or no start script and an `index.html`; or the build writes `dist/`, `build/` or `out/` | Changed files go to S3, the preview is ready at once. No build, no Lambda |
| zip | `scripts.start` is `node <file>`; no `build` or install scripts; no `Dockerfile` or `railpack.json`; Node 22 or older; dependencies have a lock file and no native code | The code runs as a Lambda ZIP on `nodejs22.x` (arm64) with the Lambda Web Adapter layer |
| image | everything else | Container image built by CodeBuild (below) |

Static apps: up to 1000 files, 20 MiB, 4 MiB per file. A path without a file extension
falls back to `index.html`. The build for a static app runs on the user's machine.

## Preview and publishing

An upload never goes live by itself. The finished version has the deployment status
`ready`. The owner clicks through it on the project page and presses Publish
(`POST /api/projects/:id/deployments/:deploymentId/publish`). Only then does the
project point to that version (and the Lambda alias moves). Until then the earlier
version stays live. Only the newest finished version can be published.

The preview is the app on its own domain inside a sandboxed frame. The launch ticket
carries the deployment ID, only the owner can get one, and the gateway session stays
bound to that version. Its cookie is `Secure; SameSite=None; Partitioned`, because the
app domain is a different website than the platform. The gateway allows framing only by
the platform (`frame-ancestors`). The preview runs the real app version, with the same
limits as the live app: the gateway forwards only GET and HEAD.

## How an image is built

1. The script uploads the app folder (secrets, `.git`, `node_modules` and built folders
   are left out, see mcp/releaseArchive.mjs) to S3.
2. CodeBuild runs [Railpack](https://railpack.com), which detects the framework
   (Vite/React, Next.js, Node, Python, Go and others) and builds a container image.
   The Railpack version is pinned in `backend/releaseImage.mjs`.
3. The build adds the Lambda Web Adapter to that image, starts it once and calls
   `GET /`. Any answer with a status below 500 counts as ready.
4. The image is pushed to ECR and deployed as a Lambda container image.

The platform does not judge whether the app works. A build that fails shows up on the
project page, and the agent publishes a corrected version.

## What the app should do

Serve the UI and API from one process and origin. Listen on the port from `PORT`
(the platform sets 8080). Handle SIGTERM. Keep no durable state in process memory or on
the local filesystem. No background jobs or WebSockets.

## Agent workflow

1. Sign in once (see docs/mcp-contract.md) and use the app's project, or create one with
   `project_create`.
2. Only when the user asks to publish: call `deploy` and run the command (see
   docs/mcp-contract.md). The upload becomes a preview; only the owner publishes it.

## Example

examples/task-list is a standalone dependency-free task app. Copy that directory into a
separate app repository to try the publish flow. Its `build` script only checks the syntax;
remove it to publish the app on the zip way.

The Lambda Web Adapter reference:
https://github.com/aws/aws-lambda-web-adapter/blob/main/README.md
