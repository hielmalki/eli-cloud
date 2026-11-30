# Self-host eli Cloud

This repository is source available under the [Sustainable Use License 1.0](../LICENSE.md).
You can run it for personal or internal business use. A public commercial
hosting service built from this code requires a separate license from the
copyright holder. This restriction means it is not OSI open source.

## What you need

- Node.js 22.13+ and npm; Python 3 and the `psql` command.
- PostgreSQL 16+ (local or managed).
- An AWS account with a Cognito User Pool and a confidential app client using
  `USER_SRP_AUTH`. This application has its own login UI and requires that
  Cognito client secret. Public self-signup is disabled; create initial users
  in Cognito first.
- To upload or run apps: an S3 bucket, IAM roles and boundaries, CodeBuild,
  Lambda and a queue. The Terraform in `terraform/` describes part of this
  AWS setup; read [its prerequisites](../terraform/README.md) before applying.
- For a public HTTPS service: an API Gateway HTTP API, a platform Lambda,
  a release-worker Lambda, and Cloudflare for the web and app domains.

The repository does not provision Cognito, PostgreSQL, the platform Lambda,
the S3 bucket or DNS automatically. Those are operator prerequisites.
Provisioning them can incur AWS and Cloudflare charges. The default examples
are placeholders; they do not point to the author's infrastructure.

## Run the platform locally

1. Create an empty PostgreSQL database and a user that can create tables.
2. In Cognito, create a user pool, configure an app client with
   `ALLOW_USER_SRP_AUTH` and a client secret, and create your first user.
3. Install dependencies and create your local configuration:

   ```sh
   npm ci
   cp .env.example .env.local
   ```

4. Edit `.env.local`: set `DATABASE_URL`, `COGNITO_USER_POOL_ID`,
   `COGNITO_APP_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `SESSION_SECRET` (at least
   32 random characters), and `APP_ORIGIN=http://127.0.0.1:5173`.
   Generate the session secret with `openssl rand -hex 32`. Keep the file local.
5. Apply the schema, start the backend and the Vite frontend:

   ```sh
   python3 database/manage.py migrate
   npm run dev
   ```

6. Open `http://127.0.0.1:5173`. The API runs on `127.0.0.1:3001`; Vite
   proxies `/api`, `/agent` and the OAuth metadata to it.

Without `SSC_RELEASE_SOURCE_BUCKET` and the AWS build resources, you can sign
in, create projects and inspect the MCP server. Publishing is unavailable.
The optional `SSC_CONTACT_RECIPIENT` and `SSC_CONTACT_SENDER` enable contact
email via SES; the waitlist recipient is reused if no contact recipient is set.
No address from the hosted instance is included in the code.

## Host a public instance on AWS and Cloudflare

The production layout in [terraform/README.md](../terraform/README.md) is the
reference implementation. Set up the AWS resources it expects and review
`terraform plan` before applying it. The Terraform currently assumes an
existing platform Lambda, Cognito pool, PostgreSQL database and release bucket.

1. Copy `terraform/terraform.tfvars.example.json` to
   `terraform/terraform.tfvars.json` and replace every `replace-with-…` value.
   Choose your AWS region and CLI profile. Create a versioned S3 release bucket.
   Follow the import instructions for an existing CodeBuild project.
2. Apply `python3 database/manage.py migrate` against your database. The
   platform and worker Lambda roles need access to the schema.
3. Configure your platform Lambda with `NODE_ENV=production`, `APP_ORIGIN`,
   `DATABASE_URL` (TLS verified), Cognito variables, `SESSION_SECRET`,
   `SSC_RELEASE_SOURCE_BUCKET`, `SSC_CODEBUILD_PROJECT`, both IAM boundary
   ARNs, and `SSC_RELEASE_QUEUE_URL`. Set `SSC_APP_DOMAIN` to a separate
   website, such as `apps.example.net`; it cannot be the same domain as the
   platform or a subdomain of it. Set `SSC_MCP_URL` if the MCP endpoint uses
   its own host. Configure the worker's database and AWS environment as
   described in the Terraform README.
4. Set `SSC_DEPLOY_AWS_PROFILE`, `SSC_AWS_REGION`, and, if your functions
   have custom names, `SSC_BACKEND_FUNCTION_NAME` and
   `SSC_WORKER_FUNCTION_NAME`. Then deploy the two Lambda packages:

   ```sh
   bash scripts/deploy-backend.sh
   bash scripts/deploy-worker.sh
   ```

5. Edit the public values in `wrangler.jsonc` for your instance:
   `API_ORIGIN` (your API Gateway), `PLATFORM_ORIGIN`, `APP_DOMAIN`, and
   `MCP_HOSTNAMES`. Set up Cloudflare routes for the platform, the MCP host,
   and the wildcard app domain, then run:

   ```sh
   npm run build
   npx wrangler deploy
   ```

6. Check `GET /agent` on the platform host, OAuth metadata under
   `/.well-known/oauth-protected-resource/mcp` on the MCP host, and that
   `POST /mcp` without a token answers 401. Open your site in a browser and
   sign in with the Cognito user you created.

The current setup is specific to AWS and Cloudflare. It is not a one-command
Docker deployment, and the infrastructure must be supplied before the full
publish pipeline works. Never commit `.env.local`, Terraform state or
`terraform.tfvars.json`.
