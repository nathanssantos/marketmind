# @marketmind/agent-kit

What the five `packages/mcp-*` servers share.

| Import | What it gives |
| --- | --- |
| `@marketmind/agent-kit` | `defineTool` (name, description, zod input and handler together) and `serveTools` (stdio server, input validation, error answers, `__health`, clean stop) |
| `@marketmind/agent-kit/trpc` | `createTrpcClient` — finds the running backend, reads with `query` (GET) and writes with `mutate` (POST) |
| `@marketmind/agent-kit/browser` | `createBrowserSession` — one headless Chromium on the dev app, restarted after a number of uses or 30 idle minutes |
| `@marketmind/agent-kit/app` | The contract with the renderer (Settings tabs, dialogs, stores) and the functions that drive it |

A server that must never write takes `Omit<TrpcClient, 'mutate'>`, as `mcp-backend` does.

The folder is not named `mcp-*` on purpose: `scripts/mcp-install.mjs` registers every `packages/mcp-*` as a server.
