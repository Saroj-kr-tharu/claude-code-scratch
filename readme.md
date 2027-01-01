# CodeSathi

Your coding companion in the terminal. CodeSathi is a learning project built with TypeScript and the Claude Agent SDK. (“Sathi” means friend in Nepali.)

> **Warning:** in `agent` mode, CodeSathi can edit files and run shell commands **without asking first**. Use it only on a project you can restore, such as a clean Git repository.

## Features

- Interactive chat that keeps context between messages
- Three modes: `agent`, `ask` and `plan`
- One-shot prompts from the command line
- Slash commands, including context usage
- Environment check with `doctor`
- Limits of 25 turns and $2.00 set on each agent query

## Requirements

- Node.js 22.22.2+ (on 22.x), 24.15+ or 26+
- pnpm
- An Anthropic API key

## Setup

```bash
git clone https://github.com/Saroj-kr-tharu/claude-code-scratch.git
cd claude-code-scratch
pnpm install
```

Create a `.env` file in the project root:

```bash
ANTHROPIC_API_KEY=your-api-key
```

## Usage

| Command | What it does |
| --- | --- |
| `pnpm dev wakeup` | Shows the banner, checks the setup, lets you pick a mode and starts chatting |
| `pnpm dev chat` | Starts a chat in `agent` mode |
| `pnpm dev chat -m ask` | Starts a chat in `ask` mode (`-v` shows message types) |
| `pnpm dev talk "explain this project"` | Sends a single prompt |
| `pnpm dev doctor` | Checks Node.js and the API key |

## Modes

| Mode | Purpose |
| --- | --- |
| `agent` | Reads, edits and runs commands |
| `ask` | Answers questions using read and web tools |
| `plan` | Explores and proposes a plan |

## Chat commands

| Command | What it does |
| --- | --- |
| `/mode agent\|ask\|plan` | Switches the permission mode |
| `/model [name]` | Switches the Claude model (e.g. `Fable 5.2`, `Opus 5.6`, `Sonnet 5.6`, `Haiku 5.5`) |
| `/init [notes]` | Creates or updates `CODESATHI.MD` with the project's rules |
| `/clear` | Starts a fresh conversation (keeps your files) |
| `/cost` | Shows session cost and token usage in USD |
| `/resume [id]` | Lists and reopens a saved chat |
| `/context` | Shows context window usage |
| `/help` | Lists the commands |
| `/exit` | Ends the chat |

**Known issue:** `/mode` changes the permission mode but not the tool lists. To get `ask` or `plan` restrictions, start a new chat with `-m`.

## Project structure

```text
src/
├── agent/      sessions, modes, permissions, message handling
├── commands/   chat and wakeup
├── config/     constants and environment checks
├── ui/         banner, colors and spinner
├── cli.ts      command definitions
└── index.ts    entry point
```

## Roadmap

- [ ] Permission prompts before edits and commands
- [ ] Safety hooks for dangerous commands and `.env` files
- [ ] Streaming output and diff preview
- [x] Session resume
- [ ] Project memory, subagents and MCP support
- [ ] Tests, a working build and a `codesathi` command

## License

ISC