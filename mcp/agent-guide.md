# eli Cloud: setup guide for AI coding agents

eli Cloud hosts small web apps. You are an AI agent and your user asked you to set it up or to deploy
an app. Follow these steps in order. Only the user can approve the sign-in in their browser. Nothing
is created or uploaded before that approval, and a deploy only creates a preview: the user publishes it.

If a command fails with "Could not resolve host" or "EPERM", your sandbox blocks the network. Ask the
user for permission and run the same command again outside the sandbox.

## 1. Add the eli Cloud MCP server

This gives you permanent eli Cloud tools. Run the line for your tool. It changes the user's
configuration, so tell them that you are doing it.

- Claude Code: `claude mcp add --transport http --scope user eli-cloud {{mcpUrl}}`
- Codex: `codex mcp add eli-cloud --url {{mcpUrl}}`
- Other tools: add a remote (Streamable HTTP) MCP server with the URL `{{mcpUrl}}`.

If the server already exists, continue. New servers usually load only when the tool starts again, so
the next steps use a script that works right away.

## 2. Download the script

It needs Node.js 22 or newer and has no dependencies.

```sh
curl -fsS {{appOrigin}}/api/releases/eli.mjs -o "${TMPDIR:-/tmp}/eli.mjs"
```

Below, `eli` stands for `node "${TMPDIR:-/tmp}/eli.mjs"`.

## 3. Sign in (needs the user)

Run `eli status`. If it reports a signed-in account, go to step 4. Otherwise:

1. Run `eli login --request "<your agent name>"`. It prints a link, a code and a check command.
2. Show the user the link and the code, and ask them to approve it. The code on the page must match.
3. Run the printed `eli login --check <ticket>` every 10 seconds, for at most 10 minutes.
   `Status: pending` means wait, `Status: authorized` means continue. `Status: denied` or
   `Status: expired` means stop and tell the user.

## 4. Choose the project

Run the commands from the app folder.

- `eli status` shows whether the folder is already linked. If it is, go to step 5.
- `eli projects` lists the user's projects. To use one: `eli link <project id>`.
- Otherwise create one: `eli create "<name>"`. Use the folder name unless the user named it.

The link is stored in `.eli-cloud.json` in the app folder.

## 5. Deploy

```sh
eli deploy <app folder>
```

If the app only needs the files its build writes to a folder (its server does nothing but serve
them), add `--static <folder>`. The platform detects the framework itself, so do not add
platform-specific files. If the command reports a problem, fix exactly that and run it again.

## 6. Report to the user

- What the command printed, including the project page.
- That the upload is a preview, and that the user publishes it on the project page.
- That the eli Cloud MCP tools are available after the next start of their tool. On first use the tool
  opens the browser once to sign in (in Claude Code: `/mcp`, in Codex: `codex mcp login eli-cloud`).

Later, when the user says "deploy to eli Cloud", call the MCP tool `deploy` with the project id from
`.eli-cloud.json` and run the command it returns.
