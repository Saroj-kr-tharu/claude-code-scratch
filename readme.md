# CodeSathi

**Your coding companion in the terminal.** CodeSathi is an interactive, safety-focused CLI built with TypeScript, Ink (React), and the [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript). (*"Sathi"* means *friend* in Nepali.)

![Node.js](https://img.shields.io/badge/Node.js-22.22.2%2B%20%7C%2024.15%2B%20%7C%2026%2B-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict%20ESM-3178C6?logo=typescript&logoColor=white)
![Claude Agent SDK](https://img.shields.io/badge/Claude%20Agent%20SDK-0.3.358-191919)
![Ink](https://img.shields.io/badge/Terminal%20UI-Ink%208%20%2B%20React%2019-61DAFB?logo=react&logoColor=black)
![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)

---

## Table of Contents

- [Features](#features)
- [Security & Guardrails](#security--guardrails)
- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [CLI Reference](#cli-reference)
- [Operating Modes](#operating-modes)
- [Interactive Chat Guide](#interactive-chat-guide)
  - [Slash Commands](#slash-commands)
  - [File Mentions (`@path`)](#file-mentions-path)
  - [Model Selection](#model-selection)
  - [Project Memory (`CODESATHI.MD`)](#project-memory-codesathimd)
  - [Session Persistence & Resume](#session-persistence--resume)
  - [Keyboard Shortcuts](#keyboard-shortcuts)
- [Configuration & Defaults](#configuration--defaults)
- [Architecture & Project Structure](#architecture--project-structure)
- [Development Conventions](#development-conventions)
- [Known Limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Features

- **Streaming Terminal UI** — Full-screen Ink (React 19) interface with real-time token streaming, live tool input/result tracking, subagent activity labeling, and scrollable history.
- **Three Operating Modes** — `agent`, `ask`, and `plan` modes to control whether CodeSathi can edit files, run commands, or stay read-only.
- **Interactive Approval & Diff Previews** — Prompts before file edits, writes, and shell commands in `agent` mode, displaying colorized diffs with line numbers and added/removed counts before you approve.
- **Defense-in-Depth Safety Hooks** — `PreToolUse` hooks block destructive shell commands and protect `.env*` secrets across file, search, and shell tools.
- **Validated File Mentions** — Type `@path/to/file` in chat or `talk` prompts to attach project files while rejecting protected `.env*` files and paths outside the workspace.
- **Filterable Slash Command Menu** — Typing `/` opens an inline, keyboard-navigable command palette showing up to 5 matching commands at a time.
- **Session Persistence & Resume** — Conversations are atomically saved to `~/.codesathi/sessions/` and can be reopened interactively via `/resume` or by session ID prefix.
- **Project Memory (`/init`)** — Inspects your repository and generates or updates `CODESATHI.MD` so project conventions load automatically into future chats.
- **Model Switching (`/model`)** — Switch mid-session using an interactive picker, preset names, aliases, or custom `claude-*` model IDs.
- **Cost & Context Visibility** — Track per-model token usage and estimated USD spend with `/cost`, and inspect context window usage with `/context`.
- **Non-Destructive Interrupts** — Press `Esc` or `Ctrl+C` during a turn to cancel active work without closing the chat session.
- **Preflight & One-Shot Workflows** — Launch via `wakeup` (banner, environment check, mode picker, then chat), send single prompts with `talk`, or verify setup with `doctor`.

---

## Security & Guardrails

CodeSathi applies multiple layers of protection by default, though you should still run `agent` mode inside a recoverable workspace (such as a clean Git repository).

| Layer | Behavior |
| --- | --- |
| **Interactive Approvals** | In `agent` mode (`permissionMode: "default"`), `Edit`, `MultiEdit`, `Write`, `NotebookEdit`, `Bash`, and `PowerShell` require explicit approval (`Yes`, `No`, or session-only `Always allow`). |
| **Session-Scoped Rules** | Selecting `Always allow` uses `destination: "session"` and is never written to persistent settings files. |
| **Delete Confirmation** | Delete commands (`rm`, `rmdir`, `del`, `erase`, `Remove-Item`, `git rm`, `rimraf`, `find -delete`, etc.) always prompt for confirmation and are never auto-allowed by session rules. |
| **Dangerous Command Blocking** | `PreToolUse` hook denies destructive patterns including recursive deletes on root/home/current/parent/wildcard paths, `mkfs`, `fdisk`, `diskpart`, `format <drive>:`, `dd if=`, fork bombs, power/shutdown commands, piped remote execution (`curl \| sh`, `irm \| iex`), `chmod -R 777` on broad paths, `git push --force` / `-f` (allows `--force-with-lease`), `git reset --hard`, and `git clean -f`. |
| **`.env` Protection** | `Read`, `Edit`, `MultiEdit`, `Write`, `NotebookEdit`, `Glob`, `Grep`, `Bash`, `PowerShell`, and `@path` mentions deny access to `.env` and `.env.*` files. Safe templates (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`) remain allowed. |
| **Workspace Boundary** | `@path` mentions resolve symlinks via `realpath` and reject any file pointing outside the current project directory. |
| **Fail-Closed Hooks** | The `PreToolUse` safety hook matcher is configured with `onFailure: "block"`. |
| **Budget & Turn Caps** | Each conversation is limited to **25 turns** and **USD 2.00** (`maxTurns: 25`, `maxBudgetUsd: 2.0`). |

> **Note:** `talk` runs one-shot queries using `agent` mode defaults without an interactive UI prompt handler registered on Ink; it falls back to the terminal `@inquirer/prompts` permission prompt for write and shell tools.

---

## Requirements

- **Node.js**: `22.22.2+` (on 22.x), `24.15.0+`, or `26.0.0+`
  *(required by `@inquirer/prompts@10.0.3`; other runtime packages such as `ink`, `chalk`, `commander`, `execa`, `ora`, and `boxen` require Node.js `22+`, while the built-in `doctor` check currently only enforces `>= 18`)*
- **Package manager**: `pnpm` (`packageManager: pnpm@12.31.0`)
- **API key**: An [Anthropic API key](https://console.anthropic.com/) with access to Claude models

---

## Quick Start

### 1. Clone and install

```bash
git clone https://github.com/Saroj-kr-tharu/claude-code-scratch.git
cd claude-code-scratch
pnpm install
```

### 2. Configure your environment

Create a `.env` file in the project root (no `.env.example` template is currently included in the repo):

```env
ANTHROPIC_API_KEY=your-anthropic-api-key
```

> Never commit `.env` to version control; it is already listed in `.gitignore`.

### 3. Verify setup

```bash
pnpm dev doctor
```

Expected output:

```text
✔️ Node.js Is >= 18
✔️ Anthropic API Key is set
```

### 4. Launch CodeSathi

```bash
pnpm dev wakeup
```

This displays the startup banner, runs environment checks, opens an interactive mode picker, and transitions directly into chat.

---

## CLI Reference

All commands run through `pnpm dev <command>` (invoking `tsx src/index.ts`).

| Command | Description |
| --- | --- |
| `pnpm dev wakeup` | Displays the banner, runs preflight checks, lets you choose a mode, and starts chat |
| `pnpm dev chat` | Starts an interactive streaming chat session in `agent` mode |
| `pnpm dev chat -m <mode>` | Starts chat in `agent`, `ask`, or `plan` mode (long flag: `--mode <mode>`) |
| `pnpm dev chat -v` | Enables verbose mode, logging SDK message types such as `[system]` or `[assistant]` (long flag: `--verbose`) |
| `pnpm dev talk "<prompt>"` | Sends a one-shot prompt (with `@path` mention validation) and streams output to stdout |
| `pnpm dev doctor` | Verifies Node.js version and `ANTHROPIC_API_KEY` availability |
| `pnpm dev banner` | Prints the CodeSathi ASCII banner |
| `pnpm dev --help` | Displays CLI help and available subcommands |
| `pnpm dev --version` | Prints CLI version (`1.0.0`) |

**Examples:**

```bash
# Start read-only exploration chat with verbose SDK message logging
pnpm dev chat -m ask -v

# Start planning mode to design changes without modifying files
pnpm dev chat --mode plan

# Ask a one-shot question referencing a specific file
pnpm dev talk "Explain how @src/agent/hooks.ts protects environment files"
```

---

## Operating Modes

| Mode | SDK `permissionMode` | Default Tool Access | Best For |
| --- | --- | --- | --- |
| `agent` | `default` | Full tool set; edits, writes, and shell commands require interactive approval | Implementing features, fixing bugs, running checks |
| `ask` | `dontAsk` | Read-only (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`); write/shell tools blocked | Answering questions and exploring code safely |
| `plan` | `plan` | Read-only (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`); write/shell tools blocked | Architectural exploration and proposing step-by-step plans |

> **Important caveat:** Switching modes mid-session with `/mode` or `Shift+Tab` updates the SDK `permissionMode`, **not** the `allowedTools` / `disallowedTools` lists. For strict `ask` or `plan` tool restrictions, launch the chat with `pnpm dev chat -m ask` or `pnpm dev chat -m plan`.

---

## Interactive Chat Guide

### Slash Commands

Type `/` at the start of the prompt to open the live-filtering slash command menu (up to 5 items visible at once).

| Command | Description |
| --- | --- |
| `/mode agent\|ask\|plan` | Switch permission mode mid-session |
| `/model [name]` | Open the model picker or switch directly (e.g., `/model sonnet`, `/model Opus 5.6`, `/model claude-sonnet-5-6`) |
| `/init [notes]` | Inspect the repo and create or update `CODESATHI.MD` with project memory rules (requires `agent` mode) |
| `/clear` | Save the current chat, archive its launch cost, and start a fresh conversation without touching files |
| `/cost` | Show estimated USD cost, turn count, duration, budget remaining, and per-model token breakdown |
| `/resume [id]` | Open the interactive session picker or resume a saved chat by full ID or prefix |
| `/context` | Print raw context window usage JSON from the SDK |
| `/help` | List all available slash commands |
| `/exit` | Save the session and exit chat |

### File Mentions (`@path`)

Reference files inside your prompt using `@`:

- Basic: `@src/cli.ts`
- Paths with spaces: `@"src/my file.ts"` or `@'src/my file.ts'`
- Line suffixes (accepted and stripped for validation): `@src/cli.ts:10`, `@src/cli.ts:10-25`, `@src/cli.ts#section`

Before sending a prompt, CodeSathi validates every mention:
- Existing workspace files are logged as `Attached: <relative-paths>`.
- Mentions targeting `.env*` files (except safe templates) or paths/symlinks outside the project root are **blocked** and the prompt is not sent.

### Model Selection

Default model is `haiku` (`effort: "medium"`). Built-in presets in `src/agent/models.ts`:

| Display Name | Model ID | Common Aliases | Intended Use |
| --- | --- | --- | --- |
| **Fable 5.2** | `claude-fable-5-2` | `fable`, `fable-5.2` | Hard bugs and complex reasoning |
| **Opus 5.6** | `claude-opus-5-6` | `opus`, `opus-5.6` | Deep analysis and architecture |
| **Sonnet 5.6** | `claude-sonnet-5-6` | `sonnet`, `sonnet-5.6` | Balanced speed and capability for everyday coding |
| **Haiku 5.5** | `claude-haiku-5-5` | `haiku`, `haiku-5.5` | Fastest, lowest-cost option for simple questions |

The picker also merges any additional models reported dynamically by `session.query.supportedModels()`, and `/model` accepts any custom model ID matching `claude-[a-z0-9._-]+`.

### Project Memory (`CODESATHI.MD`)

Run `/init` (or `/init <extra notes>`) from a session started in `agent` mode to inspect the repository and create or update `CODESATHI.MD` at the project root.

- If `CODESATHI.MD` already exists, `/init` reads and updates it while preserving valid custom rules.
- If `CLAUDE.md` or `.claude/CLAUDE.md` exists, `/init` reads them to keep guidance consistent and avoid duplication.
- `CODESATHI.MD` is appended to the system prompt automatically on new sessions (via `buildProjectMemoryAppend`). Run `/clear` or start a new chat to apply updates to an active session.

### Session Persistence & Resume

- Chats with at least one non-slash user message are saved automatically after each turn and on `/clear`, `/resume`, or `/exit`.
- Sessions are stored as JSON (schema version `1`) in:
  ```text
  ~/.codesathi/sessions/<session-id>.json
  ```
- Writes are **atomic** (written to a temporary file, then renamed into place).
- Run `/resume` to browse saved chats for the current working directory (up to 50 most recent), or `/resume <id-or-prefix>` to jump directly to a match.

### Keyboard Shortcuts

| Context | Key | Action |
| --- | --- | --- |
| **Prompt** | `Enter` | Submit message or slash command |
| **Prompt** | `Shift+Tab` | Cycle mode (`agent` → `ask` → `plan`) |
| **Slash Menu** | `↑` / `↓` | Navigate filtered commands |
| **Slash Menu** | `Tab` | Autocomplete selected command |
| **Slash Menu** | `Enter` | Run command (or insert trailing space if an argument is required) |
| **Slash Menu** | `Esc` | Dismiss slash menu |
| **Scrollable View** | `↑` / `↓` | Scroll message history line-by-line (when slash menu & permission prompt are closed) |
| **Scrollable View** | `PageUp` / `PageDown` | Scroll half a terminal height |
| **Scrollable View** | `Ctrl+End` | Jump back to the bottom |
| **Running Turn** | `Esc` or `Ctrl+C` | Interrupt the active turn without exiting |
| **Idle Prompt** | `Ctrl+C` | Exit CodeSathi |
| **Permission Prompt** | `↑` / `↓` or `j` / `k` | Choose `Yes`, `No`, or `Always allow` |
| **Permission Prompt** | `Enter` | Confirm selection |
| **Permission Prompt** | `Esc` or `Ctrl+C` | Deny tool call |

---

## Configuration & Defaults

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Yes | Anthropic API key loaded from `.env` (via `dotenv/config`) or process environment |

### Agent Defaults (`BASE_OPTIONS` in `src/agent/modes.ts`)

| Option | Default Value | Notes |
| --- | --- | --- |
| `model` | `"haiku"` | Overridable per session via `/model` |
| `effort` | `"medium"` | Passed to SDK query options and shown in prompt status |
| `maxTurns` | `25` | Maximum agent loop turns per conversation |
| `maxBudgetUsd` | `2.0` | Maximum estimated spend per conversation (USD) |
| `settingSources` | `["project"]` | Loads project-level SDK settings |
| `includePartialMessages` | `true` | Enables live streaming text and tool input deltas |
| `hooks` | `createSafetyHooks()` | Registers `PreToolUse` safety hooks |

---

## Architecture & Project Structure

```mermaid
flowchart LR
    CLI["src/cli.ts<br/>Commander CLI"] --> WakeUp["commands/wake-up.ts"]
    CLI --> Chat["commands/chat.ts"]
    CLI --> Talk["agent/run-query.ts"]
    CLI --> Doctor["config/env.ts"]

    WakeUp --> Chat
    Chat --> Session["agent/create-session.ts"]
    Chat --> InkUI["ui/ink/*<br/>Ink Screens & Pickers"]
    Chat --> Store["agent/session-store.ts<br/>~/.codesathi/sessions"]

    Session --> Modes["agent/modes.ts<br/>BASE_OPTIONS & modes"]
    Talk --> Modes

    Modes --> Hooks["agent/hooks.ts<br/>PreToolUse Safety"]
    Modes --> Perms["agent/permission.ts<br/>canUseTool + Diffs"]
    Modes --> Memory["agent/project-memory.ts<br/>CODESATHI.MD"]
    Chat --> Mentions["agent/file-mentions.ts<br/>@path Validator"]
    Chat --> Models["agent/models.ts<br/>Presets & Aliases"]
```

```text
src/
├── index.ts                      # Entry point; parses CLI arguments
├── cli.ts                        # Commander program & subcommand definitions
├── commands/
│   ├── chat.ts                   # Interactive session controller, slash commands, SDK stream loop
│   └── wake-up.ts                # Banner → preflight checks → Ink mode picker → chat
├── agent/
│   ├── create-session.ts         # Creates streaming SDK query() session with InputQueue
│   ├── run-query.ts              # One-shot query runner for `talk`
│   ├── modes.ts                  # CliMode, BASE_OPTIONS, READ_TOOLS, BLOCKED_WRITE_TOOLS
│   ├── models.ts                 # Model presets, aliases, SDK merging, input resolver
│   ├── permission.ts             # Serialized canUseTool handler & session-scoped approvals
│   ├── hooks.ts                  # PreToolUse safety hooks (.env, dangerous & delete commands)
│   ├── file-mentions.ts          # @path parser, symlink-safe boundary & .env checks
│   ├── project-memory.ts         # CODESATHI.MD discovery, sync loader & /init prompt builder
│   ├── session-store.ts          # Atomic JSON session persistence & lookup
│   ├── message-handler.ts        # SDK message parser & tool input formatters
│   └── input-queue.ts            # Async generator queue for multi-turn prompts
├── config/
│   ├── constants.ts              # CLI_MODES, descriptions, symbols, SLASH_COMMANDS
│   └── env.ts                    # dotenv loader, requireApiKey(), environment checks
└── ui/
    ├── banner.ts                 # ASCII art banner rendering (figlet + boxen + chalk)
    ├── diff.ts                   # Unified diff builder & ANSI formatter
    ├── format.ts                 # Color helpers & truncation utilities
    ├── spinner.ts                # Ora spinner wrapper for non-Ink flows
    └── ink/                      # React/Ink components (written in .ts using createElement)
        ├── chat-screen.ts        # Full-screen chat layout, state controller & keybindings
        ├── chat-header.ts        # Model & workspace header bar
        ├── chat-messages.ts      # Scrollable transcript & tool call renderer
        ├── chat-prompt.ts        # Input box, spinner, turn summary & status footer
        ├── chat-slash-menu.ts    # Filtered 5-row slash command autocomplete menu
        ├── chat-permission-prompt.ts # Inline approval dialog with diff preview
        ├── chat-model-picker.ts  # Interactive /model selector overlay
        ├── chat-resume-picker.ts # Interactive /resume selector overlay
        ├── mode-picker.ts        # Mode picker cards
        ├── permission.ts         # Permission prompt callback types
        ├── banner.ts             # Ink banner wrapper
        └── wakeup-screen.ts      # Preflight & mode selection Ink screen
```

---

## Development Conventions

- **ESM + `NodeNext`**: All relative imports include the `.js` extension (e.g., `import { createCli } from "./cli.js"`). Use `import type` for type-only imports.
- **Strict TypeScript**: `tsconfig.json` enables `strict: true` targeting `ES2022` with `rootDir: "src"` and `outDir: "dist"`. Exported functions declare explicit return types and named option/prop `type` aliases.
- **No JSX in Ink UI**: Components in `src/ui/ink/` are plain `.ts` files using `createElement as h` from `react` with Ink primitives (`Box`, `Text`).
- **Naming**: `kebab-case` filenames, `camelCase` functions, `PascalCase` types/components, `UPPER_SNAKE_CASE` constants.
- **Error Handling**: CLI setup actions throw clear `Error` instances; interactive chat captures runtime errors into UI transcript entries instead of crashing.

---

## Known Limitations

This project is actively evolving. Current known gaps in the repository:

- **Dynamic mode tool lists**: `/mode` and `Shift+Tab` change the SDK `permissionMode` but do not replace `allowedTools` / `disallowedTools`. Start with `-m ask` or `-m plan` for full read-only enforcement.
- **Build & start scripts**: `"build": "tsx "` in `package.json` is incomplete and produces no `dist/` directory, so `pnpm start` (`node dist/index.js`) does not work yet. Use `pnpm dev <command>`.
- **No test, lint, or TypeScript compiler dependency**: `"test"` is a placeholder script, no linter/formatter is configured, and `devDependencies` contains a misspelled `"typecript": "0.0.1-security"` entry instead of `typescript`.
- **Missing `.env.example`**: `requireApiKey()` references `.env.example`, which is not currently present in the repository.
- **`doctor` version check**: `doctor` and `getEnvironmentChecks()` check Node `>= 18`, while `@inquirer/prompts` requires `22.22.2+` (22.x), `24.15.0+`, or `26.0.0+`.
- **Delete prompt option display in Ink**: In `chat-permission-prompt.ts`, the `Always allow` option is rendered on delete commands (though `permission.ts` ensures it is never persisted as a session rule).
- **Untracked lock/workspace files**: `pnpm-lock.yaml` and `pnpm-workspace.yaml` are currently listed in `.gitignore`.
- **`talk` flags**: `talk` forwards `opts.verbose` internally, but Commander does not yet declare `-v, --verbose` or `-m, --mode` on the `talk` subcommand.
- **No global binary yet**: A `codesathi` bin entry is not yet exposed in `package.json`.

---

## Roadmap

- [x] Interactive streaming chat UI with Ink (React 19)
- [x] Permission prompts with colorized diff previews before edits and commands
- [x] `PreToolUse` safety hooks for dangerous commands and protected `.env` files
- [x] Session persistence and interactive `/resume`
- [x] File mentions (`@path`) with workspace and `.env` validation
- [x] Project memory via `/init` (`CODESATHI.MD`)
- [x] Model switching (`/model`), `/clear`, `/cost`, and filterable `/` menu
- [x] Non-destructive turn interrupts (`Esc` / `Ctrl+C`)
- [ ] Sync `allowedTools` / `disallowedTools` when switching modes mid-session
- [ ] Fix `build` script (`typescript`), remove `"typecript"` typo, and expose a `codesathi` bin command
- [ ] Add `.env.example`, automated tests, linting, and accurate Node version check in `doctor`
- [ ] Hide `Always allow` option in Ink prompt for delete commands
- [ ] Support `-m` / `-v` flags on `talk`
- [ ] Subagent orchestration and MCP server support

---

## Troubleshooting

- **`Missing ANTHROPIC_API_KEY`**: Create a `.env` file in the project root containing `ANTHROPIC_API_KEY=your-key` and re-run `pnpm dev doctor`.
- **Node.js / dependency install errors**: Upgrade to Node.js `22.22.2+`, `24.15.0+`, or `26.0.0+` and verify `pnpm --version` matches the declared toolchain (`pnpm@12.31.0`).
- **`Blocked file mention` error**: CodeSathi blocks `@` mentions pointing to protected `.env*` files or outside the current working directory. Reference `.env.example` or a file inside your repository instead.
- **`/init needs agent mode` error**: `/init` requires write access. Start chat with `pnpm dev chat` (or switch to `agent` mode if the session was launched in `agent` mode).
- **Commands still permitted after `/mode ask`**: Restart the session with `pnpm dev chat -m ask` so read-only tool lists are applied from initialization.

---

## License

ISC — see `package.json` for details.
