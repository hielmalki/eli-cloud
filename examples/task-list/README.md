# Example: browser-local task list

This directory is an independent app root. Copy it into a separate repository and
open that repository in your coding agent. Do not deploy the Small Software Cloud
platform repository as the example app.

From this directory:

    npm ci
    npm run build
    npm start

Open http://127.0.0.1:8080. GET /health must return HTTP 200 and {"status":"ok"}.
Use PORT to override the port for local tests; the platform runs the app on 8080.
The build script checks JavaScript syntax; no transpilation or asset bundling is needed here.

Tasks are stored in localStorage for this browser and origin. They are not shared
between users or backed up. No PostgreSQL, file service, credentials or backend task
API is used. The example demonstrates HTTP preparation, not production persistence.

After connecting your agent, ask it to publish the app. The platform detects the
framework itself, so the app needs no platform-specific files.
