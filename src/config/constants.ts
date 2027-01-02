import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type { CliMode } from "../agent/modes.js";

export const CLI_MODES: CliMode[] = ["agent", "ask", "plan"];

export const EFFORT_LEVELS: readonly EffortLevel[] = [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
] as const;

export const EFFORT_DESCRIPTIONS: Record<EffortLevel, string> = {
    low: "Fastest responses with minimal thinking",
    medium: "Balanced reasoning and speed (default)",
    high: "Deeper reasoning for complex tasks",
    xhigh: "Extra-deep reasoning for hard problems",
    max: "Maximum reasoning effort (session only)",
};

export const EFFORT_SYMBOLS: Record<EffortLevel, string> = {
    low: "◔",
    medium: "◐",
    high: "◕",
    xhigh: "●",
    max: "◉",
};

export const MODE_DESCRIPTIONS: Record<CliMode, string> = {
    agent: "Read, edit, and run commands — full agent loop with tools",
    ask: "Read-only exploration — answers without changing files",
    plan: "Explore and propose a plan — no file edits applied",
};

export const MODE_CARD_LINES: Record<CliMode, readonly [string, string]> = {
    agent: ["Read, edit, and run commands —", "full agent loop with tools"],
    ask: ["Read-only exploration —", "answers without changing files"],
    plan: ["Explore and propose a plan —", "no file edits applied"],
};

export const MODE_SHORT_LABELS: Record<CliMode, string> = {
    agent: "full tool loop",
    ask: "read-only",
    plan: "propose a plan",
};

export const MODE_SYMBOLS: Record<CliMode, string> = {
    agent: "◆",
    ask: "◇",
    plan: "◈",
};

export const SLASH_COMMANDS = [
    { command: "/mode [agent|ask|plan]", description: "Switch permission mode mid-session" },
    { command: "/model [name]", description: "Switch Claude model (Fable 5.2, Opus 5.6, Sonnet 5.6, Haiku 5.5)" },
    { command: "/effort [level]", description: "Switch reasoning effort (low, medium, high, xhigh, max)" },
    { command: "/theme [name]", description: "Switch color theme (dark, light, dracula, nord, monokai, catppuccin)" },
    { command: "/undo [list|--force]", description: "Restore files from the last edit" },
    { command: "/init [notes]", description: "Create or update CODESATHI.MD with project rules" },
    { command: "/compact [focus]", description: "Summarize older history to free context window space" },
    { command: "/clear", description: "Start a fresh conversation (keeps your files)" },
    { command: "/cost", description: "Show session cost and token usage in USD" },
    { command: "/resume [id]", description: "List and reopen a saved chat" },
    { command: "/help", description: "Show slash commands" },
    { command: "/setup", description: "Configure username, API key, and theme" },
    { command: "/doctor", description: "Check Node.js, username, API key, and theme setup" },
    { command: "/context", description: "Show context window usage" },
    { command: "/login", description: "Log in with username and API key" },
    { command: "/logout", description: "Log out and remove saved API key" },
    { command: "/exit", description: "End the chat session" },
] as const;