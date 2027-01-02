# CODESATHI.MD

## Overview

CodeSathi is an interactive, safety-focused terminal CLI for working with code, built on the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`). It is TypeScript (strict, ESM, NodeNext) running on Node.js 22+, with Ink 8 / React 19 for the full-screen UI, Commander for subcommands, and pnpm (`pnpm@12.31.0`) as the package manager.

## Commands

Run from the project root. Verified against `package.json` and the source.

| Purpose | Command | Status |
| --- | --- | --- |
| Install | `pnpm install` | Works |
| Run CLI (dev) | `pnpm dev <command>` (runs `tsx src/index.ts`) | Works — the only supported way to run |
| Preflight check | `pnpm dev doctor` | Works |
| Launch wizard | `pnpm dev wakeup` | Works |
| Interactive chat | `pnpm dev chat [-m agent\|ask\|plan] [-v]` | Works |
| One-shot prompt | `pnpm dev talk "<prompt>"` | Works |
| Login / logout | `pnpm dev login` / `pnpm dev logout` | Works |
| Banner | `pnpm dev banner` | Works |
| Typecheck | `pnpm exec tsc --noEmit` | Works (exit 0). No `typecheck` script; `typescript@^7.1.2` is a devDependency |
| Build | `pnpm build` | **Broken** — script is `"tsx "` and produces no `dist/` |
| Start | `pnpm start` | **Broken** — runs `node dist/index.js`, which is never built |
| Test | `pnpm test` | **Placeholder** — echoes an error and exits 1. No test files exist |
| Lint / format | — | Not configured |

## Project layout

```
src/
├── index.ts            # Entry: createCli().parse(process.argv)
├── cli.ts              # Commander program: banner, login, logout, talk, wakeup, chat, doctor
├── commands/
│   ├── chat.ts         # Interactive session controller, slash commands, SDK stream loop
│   ├── wake-up.ts      # Banner → preflight → mode picker → chat
│   └── auth.ts         # login / logout flows
├── agent/
│   ├── modes.ts        # CliMode, BASE_OPTIONS (model, maxTurns, maxBudgetUsd, hooks), per-mode options
│   ├── sandbox.ts      # OS sandbox config (fail-closed, .env & credential denies)
│   ├── hooks.ts        # Secondary PreToolUse safety hooks (.env/globs, wrappers, destructive cmds)
│   ├── undo-store.ts   # Pre-edit file checkpoints for /undo; merged into hooks via mergeHooks
│   ├── permission.ts   # canUseTool handler, session-scoped approvals, diffs
│   ├── create-session.ts / run-query.ts  # Streaming session (chat) / one-shot query (talk)
│   ├── project-memory.ts # CODESATHI.MD discovery, loader, /init prompt builder
│   ├── file-mentions.ts  # @path parsing and validation (symlink/.env/boundary checks)
│   ├── models.ts       # Model presets, aliases, custom claude-* IDs
│   ├── session-store.ts  # Atomic JSON persistence in ~/.codesathi/sessions/
│   └── message-handler.ts, input-queue.ts
├── config/
│   ├── env.ts          # requireApiKey(), ensureNodeVersion(), environment checks
│   ├── credentials.ts  # Saved API key (service `codesathi`, via @napi-rs/keyring)
│   └── constants.ts    # CLI_MODES, EFFORT_LEVELS, SLASH_COMMANDS
└── ui/
    ├── banner.ts, diff.ts, format.ts, spinner.ts
    └── ink/            # Ink screens/components, written as .ts using createElement
                        # (includes chat-effort-picker.ts and chat-login-prompt.ts)
```

Entry point: `src/index.ts` → `src/cli.ts`. Main orchestration lives in `src/commands/chat.ts` and `src/agent/modes.ts`.

## Rules & conventions

- **Modules**: ESM (`"type": "module"`), `module`/`moduleResolution` = `NodeNext`. All relative imports carry a `.js` extension (e.g., `import { createCli } from "./cli.js"`). Use `import type` for type-only imports.
- **Typing**: `strict: true`, target `ES2022`, `rootDir: src`, `outDir: dist`, `include: src/**/*.ts`. Exported functions declare explicit return types (see `project-memory.ts`, `modes.ts`) and use named `type` aliases for options/props (e.g., `ProjectMemoryStatus`, `EnvCheck`).
- **Ink UI has no JSX**: all files in `src/ui/ink/` are `.ts` (no `.tsx`) and build elements with `createElement as h` from `react`, using Ink primitives (`Box`, `Text`).
- **Naming**: kebab-case filenames, camelCase functions, PascalCase types/components, UPPER_SNAKE_CASE constants.
- **Modes map to SDK permission modes** (`cliModeToPermissionMode` in `modes.ts`): `agent` → `default` (approval prompts), `ask` → `dontAsk` + read-only tools, `plan` → `plan` + read-only tools. Read tools: `Read, Glob, Grep, WebSearch, WebFetch`. Blocked write tools: `Edit, MultiEdit, Write, NotebookEdit, Bash, PowerShell`.
- **Error handling**: CLI action handlers throw clear `Error`s; the interactive chat catches runtime errors and shows them in the transcript instead of crashing.
- **Project memory**: `CODESATHI.MD` is appended to the system prompt for new sessions via `buildProjectMemoryAppend`. Keep it concrete and repo-specific.

## Constraints & gotchas

- **Never read or commit `.env`** (it exists at the root and holds `ANTHROPIC_API_KEY`). `.env*` files are blocked by the safety hooks and `@` mentions. Safe templates (`.env.example`, etc.) are allowed by the hooks, but `.env.example` does not exist in the repo yet.
- **Safety guardrails are protected**: `src/agent/sandbox.ts` (`buildSandboxSettings`, fail-closed OS sandbox on macOS/Linux/WSL with warned fallback on Windows in `agent` mode), `src/agent/hooks.ts` (`createSafetyHooks`, secondary `PreToolUse` matcher with `onFailure: "block"`), the `mergeHooks` wiring in `modes.ts`, and the approval flow in `permission.ts` (no blanket `Always allow` for `Bash`/`PowerShell` or delete commands) are core guardrails. Changes there need explicit review and manual testing, since there are no automated tests.
- **`/undo` checkpoints**: `undo-store.ts` snapshots files before edits. `/undo --force` overwrites manual changes made since the checkpoint, so don't use it casually.
- **Budget/turn caps** live in `BASE_OPTIONS` (`maxTurns: 25`, `maxBudgetUsd: 2.0`). Don't raise them silently.
- **Mode switching gap**: `/mode` and `Shift+Tab` change only the SDK `permissionMode`, not `allowedTools`/`disallowedTools`. For strict read-only enforcement, launch with `pnpm dev chat -m ask` or `-m plan`.
- **`requireApiKey()` error text** tells users to copy `.env.example`, which is missing.
- **Node version mismatch**: `doctor` and `ensureNodeVersion()` in `config/env.ts` enforce Node `>= 18`, but `@inquirer/prompts@10` requires Node `22.22.2+`, `24.15.0+`, or `26.0.0+`. Prefer the higher floor when testing.
- **`talk` options**: `talk` forwards `opts.verbose` but Commander does not declare `-v`/`-m` on it (they exist only on `chat`).
- **Broken package metadata**: `main` points to `src/index.js` (not built). Don't rely on it; fix only when asked.
- **`pnpm-workspace.yaml`** contains a placeholder (`allowBuilds: esbuild: set this to true or false`), and `pnpm-workspace.yaml` / `pnpm-lock.yaml` are listed in `.gitignore`. Don't edit these as part of unrelated work.
- Full list of known gaps is in `readme.md` ("Known Limitations" and "Roadmap").
