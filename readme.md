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
  - [Reasoning Effort (`/effort`)](#reasoning-effort-effort)
  - [Undo Checkpoints (`/undo`)](#undo-checkpoints-undo)
  - [Prompt Queueing & Multi-line Editor](#prompt-queueing--multi-line-editor)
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
- **Secure Login & OS Keyring Storage** — Save your username in `~/.codesathi/config.json` and your `ANTHROPIC_API_KEY` securely in the OS keyring (`@napi-rs/keyring`) via `login` / `logout` or `/login` / `/logout` (with environment variable fallback).
- **Three Operating Modes** — `agent`, `ask`, and `plan` modes with an interactive `/mode` picker and `Shift+Tab` cycling that recreate the session so both `permissionMode` and tool restrictions stay in sync.
- **Interactive Approval & Diff Previews** — Prompts before file edits, writes, and shell commands in `agent` mode, displaying colorized diffs with line numbers and added/removed counts before you approve.
- **File Edit Undo (`/undo`)** — Automatic pre-edit checkpoints capture files before `Edit`, `MultiEdit`, `Write`, and `NotebookEdit` calls so you can inspect and restore previous states, with conflict detection for external edits.
- **Defense-in-Depth Safety Hooks** — `PreToolUse` hooks block destructive shell commands and protect `.env*` secrets across file, search, and shell tools.
- **Validated File Mentions** — Type `@path/to/file` in chat or `talk` prompts to attach project files while rejecting protected `.env*` files and paths outside the workspace.
- **Rich Multi-line Editor & Saved Prompt History** — Move the cursor across lines, edit by word (`Ctrl+W`, `Ctrl+A`, `Ctrl+E`, `Alt`/`Ctrl` navigation), draft multi-line prompts (`Shift+Enter` or `\` + `Enter`, preserving pasted newlines), and recall history saved in `~/.codesathi/history.json`.
- **Prompt Queueing** — Submit follow-up prompts while a turn is running; they queue visibly above the input box and run automatically when the active turn completes.
- **Filterable Slash Command Menu** — Typing `/` opens an inline, keyboard-navigable command palette showing up to 5 matching commands at a time.
- **Session Persistence & Resume** — Conversations (including mode, model, and effort) are atomically saved to `~/.codesathi/sessions/` and can be reopened interactively via `/resume` or by session ID prefix.
- **Conversation Compaction (`/compact`)** — Summarize older history mid-session (with optional focus instructions) to free context window space.
- **Project Memory (`/init`)** — Inspects your repository and generates or updates `CODESATHI.MD` so project conventions load automatically into future chats (with case-insensitive lookup).
- **Model & Effort Switching (`/model`, `/effort`)** — Switch models (presets, aliases, or custom `claude-*` IDs) and reasoning effort levels (`low`, `medium`, `high`, `xhigh`, `max`) mid-session via interactive pickers or arguments.
- **Cost & Context Visibility** — Track per-model token usage and estimated USD spend with `/cost`, and inspect context window usage with `/context`.
- **Non-Destructive Interrupts** — Press `Esc` or `Ctrl+C` during a turn to cancel active work (and clear queued prompts) without closing the chat session.
- **Preflight & One-Shot Workflows** — Launch via `wakeup` (banner, environment check, mode picker, then chat), send single prompts with `talk`, or verify setup with `doctor`.

---

## Security & Guardrails

CodeSathi applies multiple layers of protection by default, though you should still run `agent` mode inside a recoverable workspace (such as a clean Git repository).

| Layer | Behavior |
| --- | --- |
| **OS Sandbox (Primary)** | In `agent` mode, shell commands run inside the Claude Agent SDK OS sandbox (`enabled: true`, `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: false`). On macOS/Linux/WSL, `failIfUnavailable: true` enforces fail-closed isolation. On Windows, `failIfUnavailable: false` allows startup when the Windows sandbox is unavailable, with a CodeSathi warning notice. Protected `.env*` files are denied for both read and write via `filesystem` and `credentials.files`, `ANTHROPIC_API_KEY` is denied via `credentials.envVars`, and `credentials.preset: "standard"` blocks default credential stores. Inline `settings.permissions` also sets `disableBypassPermissionsMode: "disable"` and `blockWritesOutsideWorkingDirectories: true`. |
| **Interactive Approvals** | In `agent` mode (`permissionMode: "default"`), `Edit`, `MultiEdit`, `Write`, `NotebookEdit`, `Bash`, and `PowerShell` require explicit approval. `Always allow` is only offered for non-shell file edit tools (`destination: "session"`), never for `Bash`, `PowerShell`, or delete commands. |
| **Session-Scoped Rules** | Selecting `Always allow` (for file edit tools only) uses `destination: "session"` and is never written to persistent settings files. |
| **Delete Confirmation** | Delete commands (`rm`, `rmdir`, `del`, `erase`, `Remove-Item`, `git rm`, `rimraf`, `find -delete`, etc.) always prompt for confirmation and are never auto-allowed by session rules. |
| **Dangerous Command Blocking (Secondary)** | `PreToolUse` hook acts as a second defense-in-depth layer behind the OS sandbox: it expands shell wrappers (`bash -c`, `sh -c`, `eval`, `pwsh -Command`, `cmd /c`, `$(...)`, backticks), handles full binary paths and prefixes (`/bin/rm`, `sudo`, `command`, `env`), and denies destructive patterns including recursive deletes on broad/root/home paths, `mkfs`, `fdisk`, `diskpart`, `format <drive>:`, `dd if=`, fork bombs, power/shutdown commands, piped remote execution (`curl \| sh`, `irm \| iex`), `chmod -R 777` on broad paths, `git push --force` / `-f` / `+refspec` (allows `--force-with-lease`), `git reset --hard`, and `git clean -f`. |
| **`.env` Protection** | `Read`, `Edit`, `MultiEdit`, `Write`, `NotebookEdit`, `Glob`, `Grep`, `Bash`, `PowerShell`, and `@path` mentions deny access to `.env` and `.env.*` files (plus shell globs matching `.env*` such as `.e*`, `.[e]nv`, `*.env`, `.*`). Safe templates (`.env.example`, `.env.sample`, `.env.template`, `.env.dist`) remain allowed. |
| **Workspace Boundary** | `@path` mentions resolve symlinks via `realpath` and reject any file pointing outside the current project directory. |
| **Credential Storage** | `login` / `/login` saves your API key in the OS keyring (macOS Keychain, Windows Credential Manager, or Linux Secret Service) under service `codesathi` / account `anthropic-api-key`, and writes only your username to `~/.codesathi/config.json` (mode `0600`). |
| **Undo Safeguards** | `/undo` snapshots files before write tools, skips `.env*` files, symlinks, and files over 5 MB, and refuses to overwrite external manual edits unless `--force` (`-f`) is passed. |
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

### 2. Log in (or set an environment variable)

**Option A — Recommended (OS keyring):**

```bash
pnpm dev login
```

Enter your username and Anthropic API key when prompted. Your API key is stored securely in your OS keyring (macOS Keychain, Windows Credential Manager, or Linux Secret Service) and your username is saved to `~/.codesathi/config.json` — no `.env` file required. Running `wakeup`, `chat`, or `talk` in a terminal with no configured key will also launch this login prompt automatically.

**Option B — Environment variable:**

Export `ANTHROPIC_API_KEY` in your shell before running CodeSathi (`.env` files are not loaded automatically):

```sh
export ANTHROPIC_API_KEY=your-anthropic-api-key
```

> Avoid putting API keys in project `.env` files — CodeSathi does not auto-load them so a cloned repository cannot override settings like `ANTHROPIC_BASE_URL`.

### 3. Verify setup

```bash
pnpm dev doctor
```

Expected output (when logged in via keyring):

```text
✔ Node.js v22.x.x (>= 18)
✔ Anthropic API Key is set (saved in Windows Credential Manager)
✔ Logged in as <username>
```

*(If loaded from your shell environment, the second line reads `(environment)` and the third line is shown only if a username is saved.)*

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
| `pnpm dev wakeup` | Displays the banner, runs preflight checks (prompting to log in if needed), lets you choose a mode, and starts chat |
| `pnpm dev login` | Prompts for your username and Anthropic API key, storing the key securely in the OS keyring |
| `pnpm dev logout` | Removes your saved API key from the OS keyring and clears `~/.codesathi/config.json` |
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

> **Note:** Switching modes mid-session with `/mode` or `Shift+Tab` recreates the SDK session (preserving your `sdkSessionId`, model, effort, and undo checkpoints) so both `permissionMode` and `allowedTools` / `disallowedTools` match the newly selected mode.

---

## Interactive Chat Guide

### Slash Commands

Type `/` at the start of the prompt to open the live-filtering slash command menu (up to 5 items visible at once).

| Command | Description |
| --- | --- |
| `/mode [agent\|ask\|plan]` | Open the interactive mode picker or switch permission mode mid-session |
| `/model [name]` | Open the model picker or switch directly (e.g., `/model sonnet`, `/model Opus 5.6`, `/model claude-sonnet-5-6`) |
| `/effort [level]` | Open the reasoning effort picker or switch directly (`low`, `medium`, `high`, `xhigh`, `max`) |
| `/undo [list\|--force]` | Restore files from the last edit checkpoint, list checkpoints, or force-overwrite external changes (`-f` alias) |
| `/init [notes]` | Inspect the repo and create or update `CODESATHI.MD` with project memory rules (requires `agent` mode) |
| `/compact [focus]` | Summarize older conversation history to free context window space (optional focus instructions) |
| `/clear` | Save the current chat, archive its launch cost, clear undo checkpoints/queue, and start a fresh conversation without touching files |
| `/cost` | Show estimated USD cost, turn count, duration, budget remaining, and per-model token breakdown |
| `/resume [id]` | Open the interactive session picker or resume a saved chat by full ID or prefix |
| `/context` | Print raw context window usage JSON from the SDK |
| `/login` | Log in with a username and API key (saves to OS keyring and recreates the session) |
| `/logout` | Remove the saved API key from the OS keyring, clear queued prompts, and pause the session until `/login` |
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

### Reasoning Effort (`/effort`)

Switch the model's reasoning effort mid-session with `/effort` (interactive picker) or `/effort <level>`. Default is `medium`.

| Level | Symbol | Description |
| --- | --- | --- |
| `low` | `◔` | Fastest responses with minimal thinking |
| `medium` | `◐` | Balanced reasoning and speed (default) |
| `high` | `◕` | Deeper reasoning for complex tasks |
| `xhigh` | `●` | Extra-deep reasoning for hard problems |
| `max` | `◉` | Maximum reasoning effort (session only) |

CodeSathi queries `session.query.supportedModels()` when available and restricts options to the active model's supported effort levels. The selected effort is saved and restored with each session.

### Undo Checkpoints (`/undo`)

In `agent` mode, CodeSathi hooks `PreToolUse`, `PostToolUse`, and `PostToolUseFailure` on `Edit`, `MultiEdit`, `Write`, and `NotebookEdit` to snapshot target files before each turn's edits:

- `/undo` — Restores the newest checkpoint (reverting modified files and removing newly created ones).
- `/undo list` — Displays recorded checkpoints for the current session (newest first) and their affected files.
- `/undo --force` (or `/undo -f`) — Restores even if files were modified outside CodeSathi after the checkpoint.

Safety rules and limits:
- Keeps up to **50 checkpoints** in memory per session (snapshots up to **5 MB** per file).
- Skips protected `.env*` files and symlinks.
- Checkpoints are cleared on `/clear` and `/resume` and are not persisted across restarts.

### Prompt Queueing & Multi-line Editor

- **Prompt queueing**: While a turn is running, typing and submitting a regular prompt queues it instead of blocking. Up to 3 queued prompts are previewed above the input box (`↳ queued: ...`) and run automatically in order when the active turn succeeds. Interrupting a turn (`Esc` / `Ctrl+C`), hitting a turn/session error, logging out, clearing, or resuming clears the queue. Known slash commands are not queued.
- **Multi-line drafting**: Press `Shift+Enter` or type a trailing `\` and press `Enter` to insert a newline (useful in terminals that cannot distinguish `Shift+Enter`). Pasting preserves newlines automatically. The input box scrolls vertically past **8 visible lines**.
- **Saved prompt history**: Submitted prompts are deduplicated (consecutively), capped at **500 entries**, and persisted atomically to `~/.codesathi/history.json`. Press `↑` / `↓` on the top/bottom line of the draft to recall previous prompts across restarts.

### Project Memory (`CODESATHI.MD`)

Run `/init` (or `/init <extra notes>`) from a session started in `agent` mode to inspect the repository and create or update `CODESATHI.MD` at the project root.

- If `CODESATHI.MD` already exists (matched case-insensitively, e.g., `codesathi.md` on case-sensitive filesystems), `/init` reads and updates it while preserving valid custom rules.
- If `CLAUDE.md` or `.claude/CLAUDE.md` exists, `/init` reads them to keep guidance consistent and avoid duplication.
- `CODESATHI.MD` is appended to the system prompt automatically on new sessions (via `buildProjectMemoryAppend`). Run `/clear` or start a new chat to apply updates to an active session.

### Session Persistence & Resume

- Chats with at least one non-slash user message are saved automatically after each turn and on `/clear`, `/resume`, or `/exit`.
- Transient session-control commands (`/exit`, `/clear`, `/login`, `/logout`, `/resume`) are excluded from saved transcripts.
- Sessions are stored as JSON (schema version `1`, including `mode`, `model`, and `effort`) in:
  ```text
  ~/.codesathi/sessions/<session-id>.json
  ```
- Writes are **atomic** (written to a temporary file, then renamed into place).
- Run `/resume` to browse saved chats for the current working directory (up to 50 most recent), or `/resume <id-or-prefix>` to jump directly to a match.

### Keyboard Shortcuts

| Context | Key | Action |
| --- | --- | --- |
| **Prompt** | `Enter` | Submit message or slash command (or queue prompt if a turn is running) |
| **Prompt** | `Shift+Enter` or `\` + `Enter` | Insert a newline without submitting |
| **Prompt** | `←` / `→` | Move cursor left/right |
| **Prompt** | `Home` / `Ctrl+A` | Move cursor to start of line |
| **Prompt** | `End` / `Ctrl+E` | Move cursor to end of line |
| **Prompt** | `Ctrl+←` / `Alt+←` / `Alt+B` | Move cursor to previous word |
| **Prompt** | `Ctrl+→` / `Alt+→` / `Alt+F` | Move cursor to next word |
| **Prompt** | `Ctrl+W` / `Ctrl+Backspace` / `Alt+Backspace` | Delete previous word |
| **Prompt** | `Ctrl+Delete` / `Alt+Delete` / `Alt+D` | Delete next word |
| **Prompt** | `↑` / `↓` | Move between draft lines, or recall saved prompt history at top/bottom line |
| **Prompt** | `Shift+Tab` | Cycle mode (`agent` → `ask` → `plan`) |
| **Slash Menu** | `↑` / `↓` | Navigate filtered commands |
| **Slash Menu** | `Tab` | Autocomplete selected command |
| **Slash Menu** | `Enter` | Run command (or insert trailing space if an argument is required) |
| **Slash Menu** | `Esc` | Dismiss slash menu |
| **Scrollable View** | `Ctrl+↑` / `Ctrl+↓` | Scroll message history (3 lines at a time) |
| **Scrollable View** | `PageUp` / `PageDown` | Scroll half a terminal height |
| **Scrollable View** | `Ctrl+End` | Jump back to the bottom |
| **Running Turn** | `Esc` or `Ctrl+C` | Interrupt the active turn and clear queued prompts without exiting |
| **Idle Prompt** | `Ctrl+C` | Exit CodeSathi |
| **Permission Prompt** | `↑` / `↓` or `j` / `k` | Choose `Yes`, `No`, or `Always allow` |
| **Permission Prompt** | `Enter` | Confirm selection |
| **Permission Prompt** | `Esc` or `Ctrl+C` | Deny tool call |
| **Pickers (`/mode`, `/model`, `/effort`, `/resume`)** | `↑` / `↓` or `j` / `k` | Navigate options |
| **Pickers (`/mode`, `/model`, `/effort`, `/resume`)** | `Enter` | Select highlighted option |
| **Pickers (`/mode`, `/model`, `/effort`, `/resume`)** | `Esc` or `Ctrl+C` | Cancel picker |

---

## Configuration & Defaults

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Optional if logged in | Anthropic API key read from the process environment (`.env` files are not loaded automatically); takes precedence over the OS keyring when set |

### Local Storage (`~/.codesathi/` & OS Keyring)

| Location | Contents |
| --- | --- |
| OS keyring (`service: "codesathi"`, `account: "anthropic-api-key"`) | Saved `ANTHROPIC_API_KEY` managed by `@napi-rs/keyring` |
| `~/.codesathi/config.json` | Saved username (schema version `1`, mode `0600`) |
| `~/.codesathi/history.json` | Prompt history (schema version `1`, max 500 entries, mode `0600`) |
| `~/.codesathi/sessions/<session-id>.json` | Saved chat transcripts, mode, model, and effort (schema version `1`) |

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
    CLI --> Auth["commands/auth.ts<br/>login / logout"]
    CLI --> Chat["commands/chat.ts"]
    CLI --> Talk["agent/run-query.ts"]
    CLI --> Doctor["config/env.ts"]

    Auth --> Creds["config/credentials.ts<br/>OS Keyring + config.json"]
    Doctor --> Creds
    WakeUp --> Auth
    WakeUp --> Chat

    Chat --> Session["agent/create-session.ts"]
    Chat --> InkUI["ui/ink/*<br/>Ink Screens & Pickers"]
    Chat --> Store["agent/session-store.ts<br/>~/.codesathi/sessions"]
    Chat --> History["agent/prompt-history.ts<br/>~/.codesathi/history.json"]
    Chat --> Undo["agent/undo-store.ts<br/>Pre-edit Checkpoints"]

    Session --> Modes["agent/modes.ts<br/>BASE_OPTIONS & modes"]
    Session --> Undo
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
│   ├── auth.ts                   # Interactive login / logout & first-run key prompt
│   ├── chat.ts                   # Interactive session controller, slash commands, queue, SDK loop
│   └── wake-up.ts                # Banner → preflight checks → Ink mode picker → chat
├── agent/
│   ├── create-session.ts         # Creates streaming SDK query() session with InputQueue & undo hooks
│   ├── run-query.ts              # One-shot query runner for `talk`
│   ├── modes.ts                  # CliMode, BASE_OPTIONS, READ_TOOLS, BLOCKED_WRITE_TOOLS, effort parser
│   ├── models.ts                 # Model presets, aliases, SDK merging, input resolver
│   ├── permission.ts             # Serialized canUseTool handler & session-scoped approvals
│   ├── hooks.ts                  # PreToolUse safety hooks (.env, dangerous & delete commands)
│   ├── undo-store.ts             # Pre-edit file snapshots, conflict detection & hook merger for /undo
│   ├── file-mentions.ts          # @path parser, symlink-safe boundary & .env checks
│   ├── project-memory.ts         # CODESATHI.MD case-insensitive discovery, loader & /init prompt builder
│   ├── prompt-history.ts         # Atomic JSON persistence for prompt history (~/.codesathi/history.json)
│   ├── session-store.ts          # Atomic JSON session persistence & lookup (~/.codesathi/sessions/)
│   ├── message-handler.ts        # SDK message parser, compact messages & tool input formatters
│   └── input-queue.ts            # Async generator queue for multi-turn prompts
├── config/
│   ├── constants.ts              # CLI_MODES, EFFORT_LEVELS, descriptions, symbols, SLASH_COMMANDS
│   ├── credentials.ts            # OS keyring storage (@napi-rs/keyring) & username config.json
│   └── env.ts                    # requireApiKey(), environment checks
└── ui/
    ├── banner.ts                 # ASCII art banner rendering (figlet + boxen + chalk)
    ├── diff.ts                   # Unified diff builder & ANSI formatter
    ├── format.ts                 # Color helpers & truncation utilities
    ├── spinner.ts                # Ora spinner wrapper for non-Ink flows
    └── ink/                      # React/Ink components (written in .ts using createElement)
        ├── chat-screen.ts        # Full-screen chat layout, state controller & keybindings
        ├── chat-header.ts        # Mascot, model, username & workspace header bar
        ├── chat-messages.ts      # Scrollable transcript & tool call renderer
        ├── chat-prompt.ts        # Multi-line editor, cursor/history, queue preview, spinner & footer
        ├── chat-slash-menu.ts    # Filtered 5-row slash command autocomplete menu
        ├── chat-permission-prompt.ts # Inline approval dialog with diff preview
        ├── chat-mode-picker.ts   # Interactive /mode selector overlay
        ├── chat-model-picker.ts  # Interactive /model selector overlay
        ├── chat-effort-picker.ts # Interactive /effort selector overlay
        ├── chat-resume-picker.ts # Interactive /resume selector overlay
        ├── chat-login-prompt.ts  # Inline /login username & masked API key overlay
        ├── mode-picker.ts        # Wakeup mode picker cards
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

- **Build & start scripts**: `"build": "tsx "` in `package.json` is incomplete and produces no `dist/` directory, so `pnpm start` (`node dist/index.js`) does not work yet, and `"main"` points to `src/index.js`. Use `pnpm dev <command>`.
- **No test suite, linter, or `typecheck` script**: `"test"` is a placeholder script and no linter/formatter is configured. Typechecking works directly via `pnpm exec tsc --noEmit` (`typescript@^7.1.2`).
- **`doctor` version check**: `doctor` and `getEnvironmentChecks()` check Node `>= 18`, while `@inquirer/prompts` requires `22.22.2+` (22.x), `24.15.0+`, or `26.0.0+`.
- **In-memory `/undo` checkpoints**: Checkpoints are kept in memory for the current session only (up to 50 checkpoints, 5 MB per file) and are cleared on `/clear`, `/resume`, or exit.
- **Untracked lock/workspace files**: `pnpm-lock.yaml` and `pnpm-workspace.yaml` are currently listed in `.gitignore`.
- **`talk` flags**: `talk` forwards `opts.verbose` internally, but Commander does not yet declare `-v, --verbose` or `-m, --mode` on the `talk` subcommand.
- **No global binary yet**: A `codesathi` bin entry is not yet exposed in `package.json`.

---

## Roadmap

- [x] Interactive streaming chat UI with Ink (React 19)
- [x] Secure login/logout with OS keyring storage (`@napi-rs/keyring`)
- [x] Permission prompts with colorized diff previews before edits and commands
- [x] `PreToolUse` safety hooks for dangerous commands and protected `.env` files
- [x] Pre-edit undo checkpoints (`/undo`, `/undo list`, `/undo --force`)
- [x] Session persistence and interactive `/resume`
- [x] Context compaction (`/compact`)
- [x] File mentions (`@path`) with workspace and `.env` validation
- [x] Project memory via `/init` (`CODESATHI.MD` with case-insensitive lookup)
- [x] Model switching (`/model`), effort switching (`/effort`), interactive `/mode` picker, `/clear`, `/cost`, and filterable `/` menu
- [x] Sync `allowedTools` / `disallowedTools` when switching modes mid-session
- [x] Multi-line input editor, word/line shortcuts, prompt queueing, and saved prompt history
- [x] Non-destructive turn interrupts (`Esc` / `Ctrl+C`)
- [x] Fix `typescript` devDependency typo (`typescript@^7.1.2`)
- [ ] Fix `build` script, add `typecheck` script, and expose a `codesathi` bin command
- [ ] Add automated tests, linting, and accurate Node version check in `doctor`
- [x] OS sandbox enabled in `agent` mode (`failIfUnavailable: true` on macOS/Linux/WSL, warned fallback on Windows, `allowUnsandboxedCommands: false`) and hide `Always allow` for shell/delete commands
- [ ] Support `-m` / `-v` flags on `talk`
- [ ] Subagent orchestration and MCP server support

---

## Troubleshooting

- **`Missing ANTHROPIC_API_KEY`**: Run `pnpm dev login` to save your API key securely in your OS keyring, or set `ANTHROPIC_API_KEY` in your shell environment (`.env` files are not loaded automatically), then re-run `pnpm dev doctor`.
- **`You are logged out` inside chat**: Run `/login` to sign back in with your username and API key, or `/exit` to quit.
- **`Could not undo` conflict message**: A file changed outside CodeSathi after the checkpoint was recorded. Review the diff before running `/undo --force` to overwrite those external changes.
- **Node.js / dependency install errors**: Upgrade to Node.js `22.22.2+`, `24.15.0+`, or `26.0.0+` and verify `pnpm --version` matches the declared toolchain (`pnpm@12.31.0`).
- **`Blocked file mention` error**: CodeSathi blocks `@` mentions pointing to protected `.env*` files or outside the current working directory. Reference `.env.example` or a file inside your repository instead.
- **`/init needs agent mode` error**: `/init` requires write access. Switch to `agent` mode with `/mode agent` (or `Shift+Tab`) and try again.

---

## License

ISC — see `package.json` for details.
