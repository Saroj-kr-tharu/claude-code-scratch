# CODESATHI.MD

## Overview

CodeSathi (`claude-code-scratch`): a learning CLI built on the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`). It offers one-shot prompts and an interactive Ink (React) chat with agent / ask / plan permission modes. Runtime: Node.js 18+ (ESM, `"type": "module"`), TypeScript (strict), pnpm (`packageManager: pnpm@12.31.0`).

## Commands

Verified in `package.json`:

- Install: `pnpm install`. Note: `pnpm-workspace.yaml` contains a placeholder (`allowBuilds: esbuild: set this to true or false`) that is not a valid setting; fix it before relying on installs.
- Dev / run: `pnpm dev <subcommand>` (runs `tsx src/index.ts`). Subcommands: `chat [-m agent|ask|plan] [-v]`, `talk "<prompt>"`, `wakeup`, `doctor`, `banner`.
- Build: **broken**. `"build": "tsx "` has no target and produces nothing.
- Start: `pnpm start` runs `node dist/index.js`, but nothing produces `dist/`. Don't use until build is fixed.
- Test: **none**. `"test"` only echoes an error and exits 1.
- Lint / format / typecheck: **none configured**. No ESLint, Prettier, Biome, or `typescript` dependency. `tsconfig.json` exists (strict, NodeNext, `rootDir: src`), so `tsc --noEmit` is the only typecheck path, but `tsc` is not installed as a dependency.

## Project layout

- `src/index.ts`: entry point; calls `createCli().parse(process.argv)`.
- `src/cli.ts`: Commander program (`CodeSathi`) defining the subcommands above.
- `src/commands/`: `chat.ts` (interactive session controller: slash commands, SDK stream handling, saving, `/init`, `/model`, `/resume`, `/cost`), `wake-up.ts` (banner → preflight → mode picker → chat).
- `src/agent/`: `modes.ts` (`CliMode`, `BASE_OPTIONS`, `buildModeOptions`), `create-session.ts` (`query()` with an `InputQueue`), `run-query.ts` (one-shot), `permission.ts` (`canUseTool` prompts), `hooks.ts` (PreToolUse safety hooks), `file-mentions.ts` (`@path` mention extraction/validation), `project-memory.ts` (`CODESATHI.MD` discovery, sync loader, and `/init` prompt), `session-store.ts`, `models.ts`, `message-handler.ts`, `input-queue.ts`.
- `src/ui/`: plain-terminal helpers (`banner.ts`, `spinner.ts`, `diff.ts`, `format.ts`); `src/ui/ink/` holds the Ink screens and components.
- `src/config/`: `env.ts` (`requireApiKey`, loads `dotenv/config`), `constants.ts` (`CLI_MODES`, `SLASH_COMMANDS`).

## Rules & conventions

- **Modules**: ESM with `NodeNext`. Relative imports must include the `.js` extension (e.g. `from "./cli.js"`). Use `import type` for type-only imports.
- **Typing**: `strict` is on. Exported functions have explicit return types. Prop and option objects use named `type` aliases (`ChatOptions`, `RunQueryOptions`, `ChatHeaderProps`).
- **Naming**: files are kebab-case (`run-query.ts`). Functions are camelCase. Types and components are PascalCase. Constants are UPPER_SNAKE (`CLI_MODES`, `BASE_OPTIONS`).
- **Ink UI is `.ts`, not `.tsx`**: there is no JSX. Components use `createElement as h` from `react` and Ink primitives (`Box`, `Text`). Don't introduce `.tsx` or JSX without changing the build setup.
- **Errors**: throw `Error` with a clear message (`requireApiKey`). CLI actions let errors surface. Interactive chat turns them into UI entries (`ui.appendEntry({ kind: "error", ... })`) instead of crashing.
- **Modes**: `agent` uses `permissionMode: "default"` with `canUseTool` prompts. `ask` uses `dontAsk` and `plan` uses `plan`; both restrict tools to read-only (`READ_TOOLS`) and block write and shell tools (`BLOCKED_WRITE_TOOLS`). Add new tools to the correct list.
- **Permissions**: "always allow" is session-scoped only (`destination: "session"`) and is never persisted to settings. Delete commands are never auto-allowed.
- **Formatting**: no formatter is configured. Double quotes and semicolons are the norm. Indentation is mixed (2 spaces in `agent/` and `commands/chat.ts`, 4 in `cli.ts`, `run-query.ts`, `constants.ts`); match the file you are editing.

## Constraints & gotchas

- **Secrets**: never read, print, or copy `.env` files. The PreToolUse hook denies `Read`/`Edit`/`Write`/`Grep`/`Glob` and shell commands that touch `.env*` files, except `.env.example`, `.env.sample`, `.env.template`, and `.env.dist`. The app needs `ANTHROPIC_API_KEY`. `requireApiKey()` refers to a `.env.example` that is **not present** in the repo.
- **Dangerous commands are blocked** by the hook (`rm -r` on root/home/wildcard paths, `mkfs`, `dd if=`, `shutdown`, `curl | sh`, `git push --force`, `git reset --hard`, `git clean -f`, and similar). Delete commands (`rm`, `del`, `Remove-Item`, `git rm`, `rimraf`, etc.) require user confirmation.
- **Budget and turns**: `BASE_OPTIONS` sets `maxBudgetUsd: 2.0` per conversation and `maxTurns: 25`. Default model is the alias `haiku`, effort `medium`. Change these in `src/agent/modes.ts` only.
- **Suspicious dependency**: `devDependencies` contains `"typecript": "0.0.1-security"`. It is a misspelling of `typescript` and is not a TypeScript compiler. Don't treat it as one, and consider removing it.
- **Package metadata mismatch**: `"main": "src/index.js"` points at a file that doesn't exist. The program name (`CodeSathi`) differs from the package name.
- **Gitignored files**: `.gitignore` excludes `pnpm-lock.yaml` and `pnpm-workspace.yaml`, so they are not tracked. Don't rely on them being committed.
- **Project memory**: `/init` creates or updates `CODESATHI.MD` at the project root through the agent in agent mode. If `CODESATHI.MD` already exists (or `CLAUDE.md` / `.claude/CLAUDE.md` exist), `/init` reads them first to preserve rules and keep guidance consistent. New sessions load `CODESATHI.MD` into the system prompt via `buildProjectMemoryAppend` in `src/agent/modes.ts` (and project SDK settings load via `settingSources: ["project"]`). Run `/clear` to apply changes to an existing chat.
