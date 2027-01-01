import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { createSession } from "../agent/create-session.js";
import {
  formatPartialToolInput,
  formatToolInput,
  parseSdkMessage,
} from "../agent/message-handler.js";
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
  let interrupting = false;
  let activeTextEntryId: string | null = null;
  let sawTextStreamInMessage = false;
  let sawAnyTextInTurn = false;
  const streamingToolsByIndex = new Map<
    number,
    { entryId: string; name: string; rawJson: string }
  >();
  const toolEntryByUseId = new Map<string, string>();

  const sealActiveText = () => {
    if (!activeTextEntryId) return;
    const id = activeTextEntryId;
    activeTextEntryId = null;
    ui.updateEntry(id, (prev) =>
      prev.kind === "assistant" && prev.streaming
        ? { ...prev, streaming: false }
        : prev
    );
  };

  const finalizePendingTools = (failed: boolean, interrupted = false) => {
    for (const entry of ui.getState().entries) {
      if (
        entry.kind === "tool" &&
        (entry.status === "streaming" || entry.status === "running")
      ) {
        ui.updateEntry(entry.id, (prev) =>
          prev.kind === "tool"
            ? {
                ...prev,
                status: failed || interrupted ? "error" : "done",
                result:
                  interrupted && prev.result === undefined
                    ? "Interrupted by user"
                    : prev.result,
              }
            : prev
        );
      }
    }
  };

  const resetTurnTracking = () => {
    activeTextEntryId = null;
    sawTextStreamInMessage = false;
    sawAnyTextInTurn = false;
    streamingToolsByIndex.clear();
    toolEntryByUseId.clear();
  };

  const processing = (async () => {
    try {
      for await (const message of session.query) {
        if (verbose && message.type !== "stream_event") {
          ui.appendEntry({ kind: "system", text: `[${message.type}]` });
        }

        const event = parseSdkMessage(message);
        if (!event) continue;

        switch (event.type) {
          case "init":
            ui.setModel(event.model);
            break;
          case "compact":
            sealActiveText();
            ui.appendEntry({
              kind: "system",
              text: "Context compacted — older history summarized.",
            });
            break;
          case "stream_message_start":
            if (event.isSubagent) break;
            sawTextStreamInMessage = false;
            streamingToolsByIndex.clear();
            break;
          case "stream_text_delta":
            if (event.isSubagent || interrupting) break;
            sawTextStreamInMessage = true;
            sawAnyTextInTurn = true;
            if (!activeTextEntryId) {
              activeTextEntryId = ui.appendEntry({
                kind: "assistant",
                text: event.text,
                streaming: true,
              });
            } else {
              const id = activeTextEntryId;
              const delta = event.text;
              ui.updateEntry(id, (prev) =>
                prev.kind === "assistant"
                  ? { ...prev, text: prev.text + delta, streaming: true }
                  : prev
              );
            }
            break;
          case "stream_tool_start": {
            if (event.isSubagent || interrupting) break;
            sealActiveText();
            let entryId = event.id ? toolEntryByUseId.get(event.id) : undefined;
            if (!entryId) {
              entryId = ui.appendEntry({
                kind: "tool",
                toolUseId: event.id || undefined,
                name: event.name,
                input: "",
                status: "streaming",
              });
              if (event.id) {
                toolEntryByUseId.set(event.id, entryId);
              }
            }
            if (event.index >= 0) {
              streamingToolsByIndex.set(event.index, {
                entryId,
                name: event.name,
                rawJson: "",
              });
            }
            break;
          }
          case "stream_tool_input_delta": {
            if (event.isSubagent || interrupting) break;
            const slot = streamingToolsByIndex.get(event.index);
            if (!slot) break;
            slot.rawJson += event.partialJson;
            const formatted = formatPartialToolInput(slot.name, slot.rawJson);
            ui.updateEntry(slot.entryId, (prev) =>
              prev.kind === "tool" ? { ...prev, input: formatted } : prev
            );
            break;
          }
          case "stream_tool_stop": {
            if (event.isSubagent) break;
            const slot = streamingToolsByIndex.get(event.index);
            if (!slot) break;
            ui.updateEntry(slot.entryId, (prev) =>
              prev.kind === "tool" && prev.status === "streaming"
                ? { ...prev, status: "running" }
                : prev
            );
            break;
          }
          case "stream_message_stop":
            if (event.isSubagent) break;
            sealActiveText();
            break;
          case "assistant": {
            if (interrupting) break;
            if (event.isSubagent) {
              for (const tool of event.tools) {
                const formattedInput = formatToolInput(tool.name, tool.input);
                const existingId = tool.id
                  ? toolEntryByUseId.get(tool.id)
                  : undefined;
                if (existingId) {
                  ui.updateEntry(existingId, (prev) =>
                    prev.kind === "tool"
                      ? {
                          ...prev,
                          input: formattedInput,
                          status:
                            prev.status === "streaming" ? "running" : prev.status,
                        }
                      : prev
                  );
                } else {
                  const id = ui.appendEntry({
                    kind: "tool",
                    toolUseId: tool.id || undefined,
                    name: `[subagent] ${tool.name}`,
                    input: formattedInput,
                    status: "running",
                  });
                  if (tool.id) toolEntryByUseId.set(tool.id, id);
                }
              }
              break;
            }

            sealActiveText();
            for (const tool of event.tools) {
              const formattedInput = formatToolInput(tool.name, tool.input);
              const existingId = tool.id
                ? toolEntryByUseId.get(tool.id)
                : undefined;
              if (existingId) {
                ui.updateEntry(existingId, (prev) =>
                  prev.kind === "tool"
                    ? {
                        ...prev,
                        input: formattedInput,
                        status:
                          prev.status === "streaming" ? "running" : prev.status,
                      }
                    : prev
                );
              } else {
                const id = ui.appendEntry({
                  kind: "tool",
                  toolUseId: tool.id || undefined,
                  name: tool.name,
                  input: formattedInput,
                  status: "running",
                });
                if (tool.id) toolEntryByUseId.set(tool.id, id);
              }
            }
            if (event.text && !sawTextStreamInMessage) {
              ui.appendEntry({ kind: "assistant", text: event.text });
              sawAnyTextInTurn = true;
            } else if (sawTextStreamInMessage) {
              sawAnyTextInTurn = true;
            }
            sawTextStreamInMessage = false;
            streamingToolsByIndex.clear();
            break;
          }
          case "tool_results": {
            for (const res of event.results) {
              const existingId = res.toolUseId
                ? toolEntryByUseId.get(res.toolUseId)
                : undefined;
              if (existingId) {
                ui.updateEntry(existingId, (prev) =>
                  prev.kind === "tool"
                    ? {
                        ...prev,
                        result: res.content,
                        status: res.isError ? "error" : "done",
                      }
                    : prev
                );
              } else {
                ui.appendEntry({
                  kind: "tool",
                  toolUseId: res.toolUseId || undefined,
                  name: event.isSubagent ? "[subagent] tool" : "tool",
                  input: "",
                  result: res.content,
                  status: res.isError ? "error" : "done",
                });
              }
            }
            break;
          }
          case "result": {
            const wasInterrupted = interrupting;
            interrupting = false;
            sealActiveText();
            finalizePendingTools(!event.ok, wasInterrupted);
            if (!wasInterrupted && event.ok && !sawAnyTextInTurn && event.text) {
              ui.appendEntry({ kind: "assistant", text: event.text });
            }
            const elapsedSec =
              turnStartedAt !== null
                ? Math.max(0, Math.round((Date.now() - turnStartedAt) / 1000))
                : 0;
            const summary = wasInterrupted
              ? `Interrupted after ${elapsedSec}s · ${formatDoneTime(new Date())}`
              : `Worked for ${elapsedSec}s · done ${formatDoneTime(new Date())} |  ${event.numTurns} turns  |  $${event.costUsd.toFixed(4)}`;
            if (wasInterrupted) {
              ui.appendEntry({ kind: "system", text: "Interrupted by user." });
            } else if (!event.ok) {
              ui.appendEntry({ kind: "error", text: `Stopped: ${event.subtype}` });
            }
            turnStartedAt = null;
            resetTurnTracking();
            ui.finishTurn(summary);
            break;
          }
        }
      }
    } catch (error) {
      const wasInterrupted = interrupting;
      interrupting = false;
      sealActiveText();
      finalizePendingTools(true, wasInterrupted);
      resetTurnTracking();
      turnStartedAt = null;
      ui.finishTurn();
      if (wasInterrupted) {
        ui.appendEntry({ kind: "system", text: "Interrupted by user." });
      } else {
        ui.appendEntry({
          kind: "error",
          text: `Session error: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  })();

  const interruptCurrentTurn = async () => {
    if (turnStartedAt === null || interrupting) return;
    interrupting = true;
    ui.setInterrupting(true);
    sealActiveText();

    if (ui.getState().pendingPermission) {
      ui.resolvePermission("deny");
    }

    try {
      await session.query.interrupt();
    } catch (error) {
      if (turnStartedAt === null) {
        interrupting = false;
        ui.setInterrupting(false);
        return;
      }
      interrupting = false;
      finalizePendingTools(true, true);
      resetTurnTracking();
      turnStartedAt = null;
      ui.finishTurn();
      ui.appendEntry({
        kind: "error",
        text: `Failed to interrupt: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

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
      interrupting = false;
      turnStartedAt = Date.now();
      resetTurnTracking();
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
    onInterrupt: () => {
      void interruptCurrentTurn();
    },
    onExit: shutdown,
  });

  shutdown();
  await processing;
}