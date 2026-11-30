# Private app access: proposed implementation

Note (2026-11-15): this proposal assumes CloudFront in front of the API. Cloudflare has been in front since then (atlas page 01), so the CloudFront parts must be re-evaluated before anyone builds them.

Status: architecture proposal, 2026-11-03. Atlas page 06, section B (compares it with the local implementation). This is not deployed code and does not claim that the current `/api/projects/:id/access` endpoint protects a running customer app. It makes the trusted-intermediary option from the first version of the topology page concrete; the security tests below are release gates.

## Why a trusted gateway?

CloudFront does not know our project grants. A separate, platform-owned Access Gateway Lambda checks them before invoking customer code. For example: Anna shares her deployed app with Ben. Ben can open its URL because his current grant is valid. Sending that same URL to someone else grants no access.

Request path:

`Browser → CloudFront → API Gateway HTTP API → Access Gateway Lambda → App Lambda published version`

The gateway is distinct from the customer's Lambda and image. Its implementation belongs to the platform backend codebase, although it has its own deployment and narrowly scoped execution role. Cognito authenticates people; PostgreSQL determines their current project rights.

## Infrastructure contract

- Use separate platform and customer-app domains; each app gets its own hostname. Example domains in the diagram are illustrative. Cookies must be host-only. Customer JS must not run on the platform origin.
- CloudFront routes all private app paths, including assets, to HTTP API. Disable content caching and error caching for these routes. Private responses carry `Cache-Control: no-store`. This initial design deliberately sacrifices CDN caching simplicity for a clear enforcement path.
- HTTP API routes `/` and `ANY /{proxy+}` to the trusted gateway. The gateway owns `/__platform/*`; these paths never reach customer code.
- CloudFront overwrites an origin custom header, such as `X-SSC-Origin-Key`, with a high-entropy secret. The gateway rejects absent/incorrect values before doing other work. Rotate the secret; restrict access to distribution configuration and gateway secrets. This blocks casual direct API-origin access, but is not a user credential or a replacement for authorization.
- Capture the viewer host in a CloudFront viewer-request function: overwrite a dedicated `X-SSC-App-Host` header from the validated viewer Host. Explicitly forward it in the origin request policy. The gateway accepts it only with the origin marker and resolves it through the platform's host registry. Never select a Lambda from a user-provided ARN or arbitrary header. Validate custom-domain association and canonicalization before rollout.
- API Gateway has permission to invoke only the gateway, scoped to this API/stage. The gateway role has `lambda:InvokeFunction` on provisioned customer function versions only. Deployment automation maintains that scope; do not give customer roles invocation or provisioning permissions.
- App Lambda has no Function URL, public API integration or broad cross-account invocation policy. The app execution role can access only its own S3 resources and optional app database identity, never the platform database/session store. Platform IAM administrators remain privileged operators; this is an application-user boundary, not protection against account administrators.

## Login handoff, without exposing the platform session

Proposed new storage: shared PostgreSQL session and handoff tables, accessed only by trusted services. Existing local SQLite sessions are not suitable for shared Lambda instances. This document does not modify the current database schema.

1. A browser navigates to an app. With no valid app session, the gateway creates a short-lived random browser-binding value, stores its hash in a login transaction, and sets a Secure, HttpOnly, host-only binding cookie. The transaction records app ID, exact callback URL, an allowed relative return path and expiry.
2. Redirect to the platform's handoff endpoint with the opaque transaction ID. The platform authenticates through its own session and Cognito/MFA when needed. A platform-side confirmation POST with CSRF protection approves the handoff. The platform derives callback and app from trusted transaction data, never arbitrary redirect parameters.
3. The platform verifies current user and app rights, generates a cryptographically random single-use code, and stores only its hash, bound to transaction, user and app. Proposed TTL: 60 seconds. Redirect to that app's reserved callback.
4. The gateway checks code, expiry, app and binding cookie. Atomically consume the handoff so concurrent replays cannot succeed. Recheck current permissions and create an opaque app-session token with sufficient entropy. Store only its hash with user ID, app ID, expiry and revocation state.
5. Set `__Host-ssc_app` with `Secure; HttpOnly; Path=/; SameSite=Lax`, without a Domain attribute. Use a short, absolute session lifetime (initial proposal: at most one hour); renewal requires a new trusted handoff. Clear the binding cookie, then redirect with 303 to the clean relative URL.
6. Callback responses use `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, load no third-party resources and never log the query string. One-time codes and cookies must be redacted throughout CloudFront/API/gateway logging.

An app-session token is valid only for its app. Platform logout must revoke linked app sessions if global logout is promised; implement that relationship explicitly. A stolen bearer cookie remains a risk until expiry/revocation; HttpOnly is not an authorization check.

## Every request: exact decision order

1. Validate origin marker, hostname, reserved-path handling, request method and size.
2. Resolve and validate the opaque app session: hash lookup, expiry, revocation, matching app ID.
3. Query current state: user active; project enabled; user is project owner **or** has a non-revoked project grant. A platform-admin role alone never grants app-content access.
4. Require `mcp_connected_at` and a successful active deployment belonging to that same project. Also enforce a requested stop/block according to the runtime policy. Connection alone is not a successful deployment.
5. Resolve the pinned, published Lambda version from trusted deployment metadata. Do not use `$LATEST` or a client-selected function.
6. For mutating browser requests validate exact Origin and a session-bound CSRF token. Deny unexpected cross-origin requests; never configure wildcard credentialed CORS. Treat GET/HEAD as read-only in the supported app contract.
7. Invoke only after all checks succeed. Do not cache authorization decisions initially. A revocation prevents subsequent authorized requests; it cannot undo an invocation already in progress.

Missing session: redirect only for top-level HTML navigation; APIs return 401. Authenticated but unauthorized: 403 without private content. Authorized user with an unready app: a platform-owned unavailable response, never the owner's setup instructions. Database/session-store failure: 503, fail closed.

## Request and response boundary

Define a versioned app runtime adapter contract. Do not forward the raw API Gateway event. Construct a new event containing only approved method/path/query/body, selected content headers, request ID and a minimal trusted user/app identity. Drop Cookie, Authorization, origin secret, handoff values, internal platform headers and untrusted identity claims. Never place the platform session or Cognito tokens in the customer invocation.

Use synchronous `Invoke` with `InvocationType=RequestResponse` and the trusted function version. Inspect `FunctionError` and validate the returned JSON shape; Invoke HTTP 200 alone does not mean application success. Validate status, body encoding and allowed response headers. Strip hop-by-hop headers and prohibit customer `Set-Cookie` in this initial contract, so customer code cannot replace authentication cookies. Gateway-generated cookies are handled separately. Restrict redirects to app-local paths initially; reserve platform routes. This intentionally limits app compatibility and must be documented in the Codex template.

Set explicit request/response limits below every service limit, including serialized JSON/base64 overhead. Lambda synchronous invocation permits 6 MB request and response payloads; choose a smaller MVP cap and gateway/app deadlines fitting the HTTP API timeout. No streaming or WebSockets in this proposal. Large files require a separate, authorized S3 transfer design; do not quietly bypass the gateway.

## Operations and release gates

Log structured request ID, app ID, internal user ID, decision category and latency, with retention/access controls. Never log tokens, cookies, secrets, callback query strings or full bodies. Correlate gateway and app invocations by a generated request ID. Treat app logs as untrusted potentially sensitive content.

Before deployment, demonstrate:

- A valid platform login without a project grant cannot access app HTML, assets or API responses.
- A project grant cannot be reused for another host/app; forged identity and app-host headers fail.
- Direct HTTP API and direct app invocation do not bypass the intended boundary.
- Cached responses cannot leak between users; grant revocation blocks the next authorization check.
- Code replay, expired codes, missing browser binding, login CSRF and unsafe return URLs fail.
- Customer request/response content cannot steal or overwrite platform/app authentication credentials.
- Blocked users/projects, unready deployments, requested stops and database failures fail closed.
- Malformed responses, oversized payloads, app timeouts and Lambda errors produce controlled failures.

Production PostgreSQL hosting, private network connectivity, connection pooling, gateway quotas, IAM provisioning and concrete payload/time limits remain rollout decisions. The gateway must reach the platform database; customer Lambda must not. Browser-side isolation and app adapter compatibility require an actual prototype, not only a diagram.

## AWS references

- [CloudFront custom origin headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html): configured header values overwrite matching viewer values; origin checks require enforcement at the origin.
- [Lambda Invoke API](https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html): synchronous invocation, version qualification, IAM permission, payload limits and FunctionError handling.
