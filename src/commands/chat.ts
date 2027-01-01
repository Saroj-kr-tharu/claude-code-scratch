import { createSession, type AgentSession } from "../agent/create-session.js";
import {
  formatPartialToolInput,
  formatToolInput,
  parseSdkMessage,
} from "../agent/message-handler.js";
import {
  countUserMessages,
  createSessionDraft,
  listSavedSessions,
  loadSavedSession,
  saveSession,
  type SavedSession,
} from "../agent/session-store.js";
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
  session: AgentSession,
  ui: ChatUiController,
  verbose: boolean,
  actions: {
    onResume: (idArg?: string) => Promise<void>;
  }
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

  if (trimmed === "/resume" || trimmed.startsWith("/resume ")) {
    const idArg = trimmed.slice("/resume".length).trim() || undefined;
    await actions.onResume(idArg);
    return { handled: true };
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
  const cwd = process.cwd();

  const ui = createChatController({
    mode: initialMode,
    model: BASE_OPTIONS.model,
    effort: BASE_OPTIONS.effort,
    cwd,
  });

  const onPrompt = (req: Parameters<ChatUiController["requestPermission"]>[0]) =>
    ui.requestPermission(req);

  let session: AgentSession = createSession(initialMode, onPrompt);
  let currentSession: SavedSession = createSessionDraft({
    cwd,
    mode: initialMode,
    model: BASE_OPTIONS.model,
  });
  let hasPersisted = false;
  let sessionGeneration = 0;
  let saveChain: Promise<void> = Promise.resolve();
  let closing = false;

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

  const saveCurrentSession = (summaryOverride?: string | null): Promise<void> => {
    const run = async () => {
      const state = ui.getState();
      if (countUserMessages(state.entries) === 0) return;
      const snapshot: SavedSession = {
        ...currentSession,
        mode: session.mode,
        model: state.model,
        lastTurnSummary:
          summaryOverride !== undefined ? summaryOverride : state.lastTurnSummary,
        entries: state.entries,
      };
      try {
        const saved = await saveSession(snapshot);
        if (currentSession.id === saved.id) {
          currentSession = {
            ...currentSession,
            title: saved.title,
            messageCount: saved.messageCount,
            updatedAt: saved.updatedAt,
            mode: saved.mode,
            model: saved.model,
            lastTurnSummary: saved.lastTurnSummary,
            entries: saved.entries,
          };
          hasPersisted = true;
        }
      } catch (error) {
        if (!closing) {
          ui.appendEntry({
            kind: "error",
            text: `Failed to save chat: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    };
    saveChain = saveChain.then(run, run);
    return saveChain;
  };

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

  const processSession = async (activeSession: AgentSession, gen: number) => {
    const isStale = () => gen !== sessionGeneration;

    try {
      for await (const message of activeSession.query) {
        if (isStale()) break;

        if (verbose && message.type !== "stream_event") {
          ui.appendEntry({ kind: "system", text: `[${message.type}]` });
        }

        const event = parseSdkMessage(message);
        if (!event) continue;

        switch (event.type) {
          case "init":
            currentSession.sdkSessionId = event.sessionId;
            currentSession.model = event.model;
            if (!hasPersisted) {
              currentSession.id = event.sessionId;
            }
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
            void saveCurrentSession(summary);
            break;
          }
        }
      }
    } catch (error) {
      if (isStale()) return;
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
  };

  let processing: Promise<void> = processSession(session, sessionGeneration);

  const closeAgentSession = (target: AgentSession) => {
    target.inputQueue.close();
    target.query.close();
  };

  const resumeToSession = async (loaded: SavedSession) => {
    await saveCurrentSession();

    const previousSession = session;
    sessionGeneration += 1;
    const nextGen = sessionGeneration;

    interrupting = false;
    turnStartedAt = null;
    resetTurnTracking();

    closeAgentSession(previousSession);

    currentSession = {
      ...loaded,
      entries: loaded.entries.slice(),
    };
    hasPersisted = true;

    session = createSession(
      loaded.mode,
      onPrompt,
      loaded.sdkSessionId ?? undefined
    );

    ui.restoreSession({
      entries: loaded.entries,
      mode: loaded.mode,
      model: loaded.model,
      lastTurnSummary: loaded.lastTurnSummary,
    });

    const shortId = (loaded.sdkSessionId ?? loaded.id).slice(0, 8);
    ui.appendEntry({
      kind: "system",
      text: loaded.sdkSessionId
        ? `Resumed "${loaded.title}" (${shortId}) · ${loaded.mode} mode`
        : `Restored "${loaded.title}" (${shortId}) · ${loaded.mode} mode (model context starts fresh)`,
    });

    processing = processSession(session, nextGen);
  };

  const handleResume = async (idArg?: string) => {
    if (turnStartedAt !== null) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before resuming a chat.",
      });
      return;
    }

    if (idArg) {
      try {
        const loaded = await loadSavedSession(idArg, { cwd });
        if (!loaded) {
          ui.appendEntry({
            kind: "error",
            text: `No saved chat found matching "${idArg}".`,
          });
          return;
        }
        if (loaded.id === currentSession.id && hasPersisted) {
          ui.appendEntry({ kind: "system", text: "Already in that session." });
          return;
        }
        await resumeToSession(loaded);
      } catch (error) {
        ui.appendEntry({
          kind: "error",
          text: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    const sessions = await listSavedSessions({ cwd, limit: 50 });
    if (sessions.length === 0) {
      ui.appendEntry({
        kind: "system",
        text: "No saved chats found for this directory yet.",
      });
      return;
    }

    const selected = await ui.requestResumeSelection(
      sessions,
      hasPersisted ? currentSession.id : undefined
    );
    if (!selected) {
      return;
    }
    if (selected.id === currentSession.id && hasPersisted) {
      ui.appendEntry({ kind: "system", text: "Already in that session." });
      return;
    }

    const loaded = await loadSavedSession(selected.id, { cwd });
    if (!loaded) {
      ui.appendEntry({
        kind: "error",
        text: "Saved chat could not be loaded.",
      });
      return;
    }

    await resumeToSession(loaded);
  };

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
    closing = true;
    if (ui.getState().resumePicker) {
      ui.resolveResumeSelection(null);
    }
    closeAgentSession(session);
  };

  await runChatInk({
    controller: ui,
    onSubmit: async (line) => {
      ui.appendEntry({ kind: "user", text: line });

      const slash = await handleSlashCommand(line, session, ui, verbose, {
        onResume: handleResume,
      });
      if (slash.handled) {
        if (slash.exit) {
          await saveCurrentSession();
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

  await saveCurrentSession();
  shutdown();
  await processing;
}