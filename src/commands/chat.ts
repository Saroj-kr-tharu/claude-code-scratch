import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { createSession } from "../agent/create-session.js";
import { parseSdkMessage } from "../agent/message-handler.js";
import { CLI_MODES, SLASH_COMMANDS } from "../config/constants.js";
import {
  BASE_OPTIONS,
  cliModeToPermissionMode,
  parseCliMode,
  type CliMode,
} from "../agent/modes.js";
import {
  createChatController,
  runChatInk,
  type ChatUiController,
} from "../ui/ink/chat-screen.js";

export type ChatOptions = {
  mode?: CliMode;
  verbose?: boolean;
};

function formatDoneTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

async function handleSlashCommand(
  line: string,
  session: { query: Query; mode: CliMode },
  ui: ChatUiController,
  verbose: boolean
): Promise<{ handled: boolean; exit?: boolean }> {
  const trimmed = line.trim();

  if (trimmed === "/help") {
    const lines = SLASH_COMMANDS.map(
      ({ command, description }) => `  ${command.padEnd(22)} ${description}`
    );
    ui.appendEntry({ kind: "system", text: `Slash commands:\n${lines.join("\n")}` });
    return { handled: true };
  }

  if (trimmed === "/exit") {
    return { handled: true, exit: true };
  }

  if (trimmed === "/context") {
    try {
      const usage = await session.query.getContextUsage();
      ui.appendEntry({ kind: "system", text: JSON.stringify(usage, null, 2) });
    } catch {
      ui.appendEntry({
        kind: "error",
        text: "Context usage not available for this session.",
      });
    }
    return { handled: true };
  }

  if (trimmed.startsWith("/mode")) {
    const modeArg = trimmed.split(/\s+/)[1];
    if (!modeArg) {
      ui.appendEntry({ kind: "error", text: "Usage: /mode agent|ask|plan" });
      return { handled: true };
    }
    const newMode = parseCliMode(modeArg);
    if (!newMode) {
      ui.appendEntry({ kind: "error", text: `Unknown mode: ${modeArg}` });
      return { handled: true };
    }
    await session.query.setPermissionMode(cliModeToPermissionMode(newMode));
    session.mode = newMode;
    ui.setMode(newMode);
    ui.appendEntry({
      kind: "system",
      text: verbose
        ? `Mode switched to ${newMode} (${cliModeToPermissionMode(newMode)})`
        : `Mode switched to ${newMode}`,
    });
    return { handled: true };
  }

  return { handled: false };
}

export async function startChat(options: ChatOptions = {}): Promise<void> {
  const { mode: initialMode = "agent", verbose = false } = options;

  const ui = createChatController({
    mode: initialMode,
    model: BASE_OPTIONS.model,
    effort: BASE_OPTIONS.effort,
  });

  const session = createSession(initialMode, (req) => ui.requestPermission(req));

  let turnStartedAt: number | null = null;
  let turnToolCount = 0;

  const processing = (async () => {
    try {
      for await (const message of session.query) {
        if (verbose) {
          ui.appendEntry({ kind: "system", text: `[${message.type}]` });
        }

        const event = parseSdkMessage(message);
        if (!event) continue;

        switch (event.type) {
          case "init":
            ui.setModel(event.model);
            break;
          case "compact":
            ui.appendEntry({
              kind: "system",
              text: "Context compacted — older history summarized.",
            });
            break;
          case "assistant":
            if (event.tools.length > 0) {
              turnToolCount += event.tools.length;
              ui.appendEntry({
                kind: "tool",
                text: `Ran ${event.tools.length} tool${event.tools.length === 1 ? "" : "s"} (${event.tools.join(", ")})`,
              });
            }
            if (event.text) {
              ui.appendEntry({ kind: "assistant", text: event.text });
            }
            break;
          case "result": {
            const elapsedSec =
              turnStartedAt !== null
                ? Math.max(0, Math.round((Date.now() - turnStartedAt) / 1000))
                : 0;
            const summary = `Worked for ${elapsedSec}s · done ${formatDoneTime(new Date())} |  ${event.numTurns} turns  |  $${event.costUsd.toFixed(4)}`;
            if (!event.ok) {
              ui.appendEntry({ kind: "error", text: `Stopped: ${event.subtype}` });
            }
            turnStartedAt = null;
            turnToolCount = 0;
            ui.finishTurn(summary);
            break;
          }
          case "tool_result":
            if (verbose) {
              ui.appendEntry({ kind: "tool", text: `← ${event.preview}` });
            }
            break;
        }
      }
    } catch (error) {
      ui.finishTurn();
      ui.appendEntry({
        kind: "error",
        text: `Session error: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  })();

  const shutdown = () => {
    session.inputQueue.close();
    session.query.close();
  };

  await runChatInk({
    controller: ui,
    onSubmit: async (line) => {
      ui.appendEntry({ kind: "user", text: line });

      const slash = await handleSlashCommand(line, session, ui, verbose);
      if (slash.handled) {
        if (slash.exit) {
          shutdown();
          ui.exit();
        }
        return;
      }

      if (turnStartedAt !== null) return;
      turnStartedAt = Date.now();
      turnToolCount = 0;
      ui.startTurn();
      session.inputQueue.push(line);
    },
    onCycleMode: async () => {
      const idx = CLI_MODES.indexOf(session.mode);
      const nextMode = CLI_MODES[(idx + 1) % CLI_MODES.length] ?? "agent";
      await session.query.setPermissionMode(cliModeToPermissionMode(nextMode));
      session.mode = nextMode;
      ui.setMode(nextMode);
    },
    onExit: shutdown,
  });

  shutdown();
  await processing;
}