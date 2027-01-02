import type { EffortLevel, ModelUsage } from "@anthropic-ai/claude-agent-sdk";
import { createSession, type AgentSession } from "../agent/create-session.js";
import { ensureFolderTrustInteractive } from "../agent/folder-trust.js";
import {
  formatCompactBoundaryMessage,
  formatPartialToolInput,
  formatToolInput,
  parseSdkMessage,
} from "../agent/message-handler.js";
import {
  formatModelDisplay,
  formatModelLabel,
  isSameModel,
  mergeAvailableModels,
  MODEL_PRESETS,
  resolveModelInput,
} from "../agent/models.js";
import {
  countUserMessages,
  createSessionDraft,
  listSavedSessions,
  loadSavedSession,
  saveSession,
  type SavedSession,
} from "../agent/session-store.js";
import {
  formatAttachedMentionsNote,
  formatBlockedMentionsError,
  validateFileMentions,
} from "../agent/file-mentions.js";
import {
  buildInitPrompt,
  findExistingMemoryFiles,
  getProjectMemoryStatus,
  PROJECT_MEMORY_FILE,
  type ProjectMemoryStatus,
} from "../agent/project-memory.js";
import {
  formatUndoList,
  formatUndoResult,
  UndoStore,
} from "../agent/undo-store.js";
import {
  appendPromptHistory,
  loadPromptHistorySync,
  savePromptHistory,
} from "../agent/prompt-history.js";
import { CLI_MODES, EFFORT_LEVELS, SLASH_COMMANDS } from "../config/constants.js";
import {
  clearCredentials,
  getKeyringLabel,
  maskApiKey,
  readUsernameSync,
  saveCredentials,
  saveUsername,
} from "../config/credentials.js";
import { ensureNodeVersion } from "../config/env.js";
import {
  formatPlainSetupSummary,
  getSetupStatus,
} from "./setup.js";
import {
  BASE_OPTIONS,
  cliModeToPermissionMode,
  parseCliMode,
  parseEffortLevel,
  type CliMode,
} from "../agent/modes.js";
import { getSandboxFallbackWarning } from "../agent/sandbox.js";
import {
  createChatController,
  runChatInk,
  type ChatUiController,
} from "../ui/ink/chat-screen.js";
import {
  getThemeName,
  parseThemeName,
  saveTheme,
  setTheme,
  THEME_LABELS,
  THEME_NAMES,
} from "../ui/theme.js";

export type ChatOptions = {
  mode?: CliMode;
  verbose?: boolean;
  username?: string | null;
  apiKey?: string;
  trustedFolder?: boolean;
};

type SessionCostState = {
  currentCostUsd: number;
  currentTurns: number;
  currentDurationMs: number;
  currentDurationApiMs: number;
  currentModelUsage: Record<string, ModelUsage>;
  priorChatsCostUsd: number;
  priorChatsTurns: number;
  priorChatCount: number;
};

function createEmptyCostState(): SessionCostState {
  return {
    currentCostUsd: 0,
    currentTurns: 0,
    currentDurationMs: 0,
    currentDurationApiMs: 0,
    currentModelUsage: {},
    priorChatsCostUsd: 0,
    priorChatsTurns: 0,
    priorChatCount: 0,
  };
}

function formatUsd(amount: number): string {
  return `$${amount.toFixed(4)}`;
}

function formatDurationMs(ms: number): string {
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return `${mins}m ${secs}s`;
}

function formatTokenCount(count: number): string {
  return count.toLocaleString("en-US");
}

function formatCostReport(cost: SessionCostState, budgetUsd: number): string {
  const lines: string[] = [];
  const totalLaunchUsd = cost.priorChatsCostUsd + cost.currentCostUsd;

  if (cost.currentTurns === 0 && cost.currentCostUsd === 0) {
    lines.push(`Session cost: ${formatUsd(0)}`);
    lines.push("No billable turns completed in this conversation yet.");
    lines.push(`Budget limit: $${budgetUsd.toFixed(2)} per conversation`);
    if (cost.priorChatsCostUsd > 0) {
      lines.push(
        `Earlier chats this launch (${cost.priorChatCount}): ${formatUsd(cost.priorChatsCostUsd)}`
      );
      lines.push(`Total this launch: ${formatUsd(totalLaunchUsd)}`);
    }
    return lines.join("\n");
  }

  const remainingUsd = Math.max(0, budgetUsd - cost.currentCostUsd);
  const durationParts = [formatDurationMs(cost.currentDurationMs)];
  if (cost.currentDurationApiMs > 0) {
    durationParts.push(`${formatDurationMs(cost.currentDurationApiMs)} API`);
  }
  const turnLabel = `${cost.currentTurns} ${cost.currentTurns === 1 ? "turn" : "turns"}`;

  lines.push(
    `Session cost: ${formatUsd(cost.currentCostUsd)} (${turnLabel} · ${durationParts.join(", ")})`
  );
  lines.push(
    `Budget limit: ${formatUsd(cost.currentCostUsd)} / $${budgetUsd.toFixed(2)} used (${formatUsd(remainingUsd)} remaining)`
  );

  const modelEntries = Object.entries(cost.currentModelUsage).sort(
    ([, a], [, b]) => b.costUSD - a.costUSD
  );
  if (modelEntries.length > 0) {
    lines.push("");
    lines.push("Usage by model:");
    for (const [modelId, usage] of modelEntries) {
      lines.push(`  ${formatModelLabel(modelId)}  ${formatUsd(usage.costUSD)}`);
      const tokenParts = [
        `in ${formatTokenCount(usage.inputTokens)}`,
        `out ${formatTokenCount(usage.outputTokens)}`,
      ];
      if (usage.thinkingTokens && usage.thinkingTokens > 0) {
        tokenParts.push(`thinking ${formatTokenCount(usage.thinkingTokens)}`);
      }
      if (usage.cacheReadInputTokens > 0) {
        tokenParts.push(`cache read ${formatTokenCount(usage.cacheReadInputTokens)}`);
      }
      if (usage.cacheCreationInputTokens > 0) {
        tokenParts.push(`cache write ${formatTokenCount(usage.cacheCreationInputTokens)}`);
      }
      if (usage.webSearchRequests > 0) {
        tokenParts.push(`web search ${formatTokenCount(usage.webSearchRequests)}`);
      }
      lines.push(`    ${tokenParts.join(" · ")}`);
    }
  }

  if (cost.priorChatsCostUsd > 0) {
    lines.push("");
    lines.push(
      `Earlier chats this launch (${cost.priorChatCount}): ${formatUsd(cost.priorChatsCostUsd)}`
    );
    lines.push(`Total this launch: ${formatUsd(totalLaunchUsd)}`);
  }

  lines.push("");
  lines.push("Note: USD figures are estimates from the Claude Agent SDK, not a final invoice.");

  return lines.join("\n");
}

function formatDoneTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

const EXACT_SLASH_COMMANDS = new Set([
  "/help",
  "/setup",
  "/doctor",
  "/exit",
  "/login",
  "/logout",
  "/clear",
  "/cost",
  "/context",
]);

const ARG_SLASH_COMMANDS = [
  "/compact",
  "/init",
  "/model",
  "/effort",
  "/theme",
  "/undo",
  "/resume",
  "/mode",
] as const;

function isKnownSlashCommand(line: string): boolean {
  const trimmed = line.trim();
  if (EXACT_SLASH_COMMANDS.has(trimmed)) return true;
  return ARG_SLASH_COMMANDS.some(
    (cmd) => trimmed === cmd || trimmed.startsWith(`${cmd} `)
  );
}

async function handleSlashCommand(
  line: string,
  session: AgentSession,
  ui: ChatUiController,
  _verbose: boolean,
  actions: {
    onResume: (idArg?: string) => Promise<void>;
    onClear: () => Promise<void>;
    onCompact: (focus?: string) => Promise<void>;
    onMode: (modeArg?: string) => Promise<void>;
    onModel: (modelArg?: string) => Promise<void>;
    onEffort: (effortArg?: string) => Promise<void>;
    onTheme: (themeArg?: string) => Promise<void>;
    onUndo: (undoArg?: string) => Promise<void>;
    onCost: () => void;
    onInit: (notes?: string) => Promise<void>;
    onSetup: () => Promise<void>;
    onDoctor: () => Promise<void>;
    onLogin: () => Promise<void>;
    onLogout: () => Promise<void>;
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

  if (trimmed === "/setup") {
    await actions.onSetup();
    return { handled: true };
  }

  if (trimmed === "/doctor") {
    await actions.onDoctor();
    return { handled: true };
  }

  if (trimmed === "/login") {
    await actions.onLogin();
    return { handled: true };
  }

  if (trimmed === "/logout") {
    await actions.onLogout();
    return { handled: true };
  }

  if (trimmed === "/clear") {
    await actions.onClear();
    return { handled: true };
  }

  if (trimmed === "/compact" || trimmed.startsWith("/compact ")) {
    const focus = trimmed.slice("/compact".length).trim() || undefined;
    await actions.onCompact(focus);
    return { handled: true };
  }

  if (trimmed === "/cost") {
    actions.onCost();
    return { handled: true };
  }

  if (trimmed === "/init" || trimmed.startsWith("/init ")) {
    const notes = trimmed.slice("/init".length).trim() || undefined;
    await actions.onInit(notes);
    return { handled: true };
  }

  if (trimmed === "/model" || trimmed.startsWith("/model ")) {
    const modelArg = trimmed.slice("/model".length).trim() || undefined;
    await actions.onModel(modelArg);
    return { handled: true };
  }

  if (trimmed === "/effort" || trimmed.startsWith("/effort ")) {
    const effortArg = trimmed.slice("/effort".length).trim() || undefined;
    await actions.onEffort(effortArg);
    return { handled: true };
  }

  if (trimmed === "/theme" || trimmed.startsWith("/theme ")) {
    const themeArg = trimmed.slice("/theme".length).trim() || undefined;
    await actions.onTheme(themeArg);
    return { handled: true };
  }

  if (trimmed === "/undo" || trimmed.startsWith("/undo ")) {
    const undoArg = trimmed.slice("/undo".length).trim() || undefined;
    await actions.onUndo(undoArg);
    return { handled: true };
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

  if (trimmed === "/mode" || trimmed.startsWith("/mode ")) {
    const modeArg = trimmed.slice("/mode".length).trim() || undefined;
    await actions.onMode(modeArg);
    return { handled: true };
  }

  return { handled: false };
}

export async function startChat(options: ChatOptions = {}): Promise<void> {
  const { mode: initialMode = "agent", verbose = false } = options;
  const cwd = process.cwd();
  let trustedFolder = options.trustedFolder;
  if (trustedFolder === undefined) {
    const trustResult = await ensureFolderTrustInteractive(cwd);
    if (trustResult.cancelled) {
      console.log("Cancelled.");
      return;
    }
    trustedFolder = trustResult.trusted;
  }
  const initialUsername =
    options.username !== undefined ? options.username : readUsernameSync();

  const ui = createChatController({
    mode: initialMode,
    model: BASE_OPTIONS.model,
    effort: BASE_OPTIONS.effort,
    theme: getThemeName(),
    cwd,
    username: initialUsername,
  });

  const onPrompt = (req: Parameters<ChatUiController["requestPermission"]>[0]) =>
    ui.requestPermission(req);

  let activeModel: string = BASE_OPTIONS.model;
  let activeEffort: EffortLevel = BASE_OPTIONS.effort;
  let activeApiKey: string | undefined = options.apiKey;
  const undoStore = new UndoStore({ cwd });
  let session: AgentSession = createSession(
    initialMode,
    onPrompt,
    undefined,
    activeModel,
    undoStore,
    activeEffort,
    activeApiKey,
    trustedFolder
  );
  if (!trustedFolder) {
    ui.appendEntry({
      kind: "system",
      text: "Folder is not trusted — .codesathi project settings are disabled.",
    });
  }
  let shownSandboxFallbackWarning = false;
  const maybeWarnSandboxFallback = (mode: CliMode) => {
    if (mode !== "agent" || shownSandboxFallbackWarning) return;
    const warning = getSandboxFallbackWarning();
    if (!warning) return;
    shownSandboxFallbackWarning = true;
    ui.appendEntry({ kind: "warning", text: `⚠ ${warning}` });
  };
  maybeWarnSandboxFallback(initialMode);
  let loggedOut = false;
  let currentSession: SavedSession = createSessionDraft({
    cwd,
    mode: initialMode,
    model: activeModel,
    effort: activeEffort,
  });
  let hasPersisted = false;
  let sessionGeneration = 0;
  let saveChain: Promise<void> = Promise.resolve();
  let promptHistory: string[] = loadPromptHistorySync();
  let historySaveChain: Promise<void> = Promise.resolve();
  let closing = false;
  const costState = createEmptyCostState();

  const recordPromptHistory = (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return historySaveChain;
    if (promptHistory[promptHistory.length - 1] === trimmed) {
      return historySaveChain;
    }
    const nextHistory = appendPromptHistory(promptHistory, trimmed);
    promptHistory = nextHistory;
    const run = async () => {
      try {
        await savePromptHistory(nextHistory);
      } catch (error) {
        if (!closing) {
          ui.appendEntry({
            kind: "error",
            text: `Failed to save prompt history: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    };
    historySaveChain = historySaveChain.then(run, run);
    return historySaveChain;
  };

  let turnStartedAt: number | null = null;
  let startingTurn = false;
  let queuedPrompts: string[] = [];
  let drainingQueue = false;
  let interrupting = false;

  const isTurnBusy = () => turnStartedAt !== null || startingTurn;

  const syncQueuedPrompts = () => {
    ui.setQueuedPrompts(queuedPrompts);
  };

  const clearQueuedPrompts = (): number => {
    const count = queuedPrompts.length;
    if (count === 0) return 0;
    queuedPrompts = [];
    syncQueuedPrompts();
    return count;
  };

  const enqueuePrompt = (prompt: string) => {
    queuedPrompts = [...queuedPrompts, prompt];
    syncQueuedPrompts();
  };

  const reportClearedQueue = (count: number, reason?: string) => {
    if (count <= 0) return;
    const noun = count === 1 ? "prompt" : "prompts";
    ui.appendEntry({
      kind: "system",
      text: reason
        ? `Cleared ${count} queued ${noun} (${reason}).`
        : `Cleared ${count} queued ${noun}.`,
    });
  };
  let pendingInitBaseline: ProjectMemoryStatus | null = null;
  let pendingCompact = false;
  let announcedCompacting = false;
  let sawCompactBoundaryInTurn = false;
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
        effort: activeEffort,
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
            effort: saved.effort,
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
            activeModel = event.model;
            if (!hasPersisted) {
              currentSession.id = event.sessionId;
            }
            ui.setModel(event.model);
            if (event.effort) {
              activeEffort = event.effort;
              currentSession.effort = event.effort;
              ui.setEffort(event.effort);
            }
            break;
          case "compact":
            sealActiveText();
            sawCompactBoundaryInTurn = true;
            announcedCompacting = false;
            ui.appendEntry({
              kind: "system",
              text: formatCompactBoundaryMessage(event),
            });
            break;
          case "status":
            if (event.status === "compacting") {
              if (!announcedCompacting) {
                announcedCompacting = true;
                sealActiveText();
                ui.appendEntry({
                  kind: "system",
                  text: "Compacting conversation — summarizing older history to free context space…",
                });
              }
            } else if (event.status === null) {
              announcedCompacting = false;
              if (event.compactResult === "failed") {
                sealActiveText();
                ui.appendEntry({
                  kind: "error",
                  text: event.compactError
                    ? `Compaction failed: ${event.compactError}`
                    : "Compaction failed — conversation history was kept.",
                });
              }
            }
            break;
          case "local_command_output": {
            const isCompactBoilerplate =
              sawCompactBoundaryInTurn &&
              /^Compacted\b.*ctrl\+o/i.test(event.content);
            if (!isCompactBoilerplate) {
              sealActiveText();
              ui.appendEntry({ kind: "system", text: event.content });
            }
            break;
          }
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
            const initBaseline = pendingInitBaseline;
            const wasCompact = pendingCompact;
            const compactedThisTurn = sawCompactBoundaryInTurn;
            pendingInitBaseline = null;
            pendingCompact = false;
            announcedCompacting = false;
            sawCompactBoundaryInTurn = false;
            interrupting = false;
            sealActiveText();
            finalizePendingTools(!event.ok, wasInterrupted);
            costState.currentCostUsd = event.costUsd;
            costState.currentModelUsage = event.modelUsage;
            costState.currentTurns += event.numTurns;
            costState.currentDurationMs += event.durationMs;
            costState.currentDurationApiMs += event.durationApiMs;
            if (!wasInterrupted && event.ok && !sawAnyTextInTurn && event.text) {
              ui.appendEntry({ kind: "assistant", text: event.text });
            }
            const elapsedSec =
              turnStartedAt !== null
                ? Math.max(0, Math.round((Date.now() - turnStartedAt) / 1000))
                : 0;
            const summary = wasInterrupted
              ? `Interrupted after ${elapsedSec}s · ${formatDoneTime(new Date())}`
              : wasCompact && compactedThisTurn && event.ok
                ? `Compacted in ${elapsedSec}s · done ${formatDoneTime(new Date())} |  ${event.numTurns} turns  |  $${event.costUsd.toFixed(4)}`
                : `Worked for ${elapsedSec}s · done ${formatDoneTime(new Date())} |  ${event.numTurns} turns  |  $${event.costUsd.toFixed(4)}`;
            if (wasInterrupted) {
              ui.appendEntry({ kind: "system", text: "Interrupted by user." });
            } else if (!event.ok) {
              ui.appendEntry({ kind: "error", text: `Stopped: ${event.subtype}` });
            }
            if (initBaseline && !wasInterrupted && event.ok) {
              const after = await getProjectMemoryStatus(cwd);
              if (isStale()) break;
              if (!initBaseline.exists && after.exists) {
                ui.appendEntry({
                  kind: "system",
                  text: `Saved project memory to ${PROJECT_MEMORY_FILE} — loads automatically in new chats (run /clear to apply now).`,
                });
              } else if (
                initBaseline.exists &&
                after.exists &&
                after.mtimeMs !== initBaseline.mtimeMs
              ) {
                ui.appendEntry({
                  kind: "system",
                  text: `Updated project memory in ${PROJECT_MEMORY_FILE} — loads automatically in new chats (run /clear to apply now).`,
                });
              }
            }
            turnStartedAt = null;
            undoStore.endTurn();
            resetTurnTracking();
            ui.finishTurn(summary);
            void saveCurrentSession(summary);
            if (wasInterrupted) {
              reportClearedQueue(clearQueuedPrompts());
            } else if (!event.ok) {
              reportClearedQueue(clearQueuedPrompts(), "previous turn stopped");
            } else if (!closing && !loggedOut && queuedPrompts.length > 0) {
              void drainQueue();
            }
            break;
          }
        }
      }
    } catch (error) {
      if (isStale()) return;
      const wasInterrupted = interrupting;
      pendingInitBaseline = null;
      pendingCompact = false;
      announcedCompacting = false;
      sawCompactBoundaryInTurn = false;
      interrupting = false;
      sealActiveText();
      finalizePendingTools(true, wasInterrupted);
      resetTurnTracking();
      turnStartedAt = null;
      undoStore.endTurn();
      ui.finishTurn();
      if (wasInterrupted) {
        ui.appendEntry({ kind: "system", text: "Interrupted by user." });
        reportClearedQueue(clearQueuedPrompts());
      } else {
        ui.appendEntry({
          kind: "error",
          text: `Session error: ${error instanceof Error ? error.message : String(error)}`,
        });
        reportClearedQueue(clearQueuedPrompts(), "session error");
      }
    }
  };

  let processing: Promise<void> = processSession(session, sessionGeneration);

  const closeAgentSession = (target: AgentSession) => {
    target.inputQueue.close();
    target.query.close();
  };

  const archiveAndResetConversationCost = () => {
    if (costState.currentCostUsd > 0 || costState.currentTurns > 0) {
      costState.priorChatsCostUsd += costState.currentCostUsd;
      costState.priorChatsTurns += costState.currentTurns;
      costState.priorChatCount += 1;
    }
    costState.currentCostUsd = 0;
    costState.currentTurns = 0;
    costState.currentDurationMs = 0;
    costState.currentDurationApiMs = 0;
    costState.currentModelUsage = {};
  };

  const handleClear = async () => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before clearing the chat.",
      });
      return;
    }

    await saveCurrentSession();

    const previousSession = session;
    sessionGeneration += 1;
    const nextGen = sessionGeneration;

    interrupting = false;
    pendingInitBaseline = null;
    pendingCompact = false;
    announcedCompacting = false;
    sawCompactBoundaryInTurn = false;
    turnStartedAt = null;
    clearQueuedPrompts();
    undoStore.clear();
    resetTurnTracking();
    archiveAndResetConversationCost();

    closeAgentSession(previousSession);

    currentSession = createSessionDraft({
      cwd,
      mode: session.mode,
      model: activeModel,
      effort: activeEffort,
    });
    hasPersisted = false;

    session = createSession(
      session.mode,
      onPrompt,
      undefined,
      activeModel,
      undoStore,
      activeEffort,
      activeApiKey,
      trustedFolder
    );

    ui.restoreSession({
      entries: [],
      mode: session.mode,
      model: activeModel,
      effort: activeEffort,
      lastTurnSummary: null,
    });

    ui.appendEntry({
      kind: "system",
      text: `Started a fresh conversation · ${session.mode} mode · ${formatModelLabel(activeModel)} (files untouched)`,
    });

    processing = processSession(session, nextGen);
  };

  const switchMode = (nextMode: CliMode) => {
    const previousSession = session;
    sessionGeneration += 1;
    const nextGen = sessionGeneration;

    closeAgentSession(previousSession);
    currentSession.mode = nextMode;
    session = createSession(
      nextMode,
      onPrompt,
      currentSession.sdkSessionId ?? undefined,
      activeModel,
      undoStore,
      activeEffort,
      activeApiKey,
      trustedFolder
    );
    ui.setMode(nextMode);
    maybeWarnSandboxFallback(nextMode);
    processing = processSession(session, nextGen);
  };

  const handleMode = async (modeArg?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before switching modes.",
      });
      return;
    }

    const selectedMode = modeArg
      ? parseCliMode(modeArg)
      : await ui.requestModeSelection(CLI_MODES, session.mode);

    if (!modeArg && !selectedMode) {
      return;
    }

    if (!selectedMode) {
      ui.appendEntry({ kind: "error", text: `Unknown mode: ${modeArg}` });
      return;
    }

    if (selectedMode === session.mode) {
      ui.appendEntry({
        kind: "system",
        text: `Already in ${session.mode} mode.`,
      });
      return;
    }

    switchMode(selectedMode);
    ui.appendEntry({
      kind: "system",
      text: verbose
        ? `Mode switched to ${selectedMode} (${cliModeToPermissionMode(selectedMode)})`
        : `Mode switched to ${selectedMode}`,
    });
  };

  const handleModel = async (modelArg?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before switching models.",
      });
      return;
    }

    let availableModels = mergeAvailableModels();
    try {
      const sdkModels = await session.query.supportedModels();
      if (sdkModels.length > 0) {
        availableModels = mergeAvailableModels(sdkModels);
      }
    } catch {
      // Fall back to built-in model presets if the SDK cannot list models yet.
    }

    const target = modelArg
      ? resolveModelInput(modelArg, availableModels)
      : await ui.requestModelSelection(availableModels, activeModel);

    if (!modelArg && !target) {
      return;
    }

    if (!target) {
      const names = MODEL_PRESETS.map((m) => m.displayName).join(", ");
      ui.appendEntry({
        kind: "error",
        text: `Unknown model: "${modelArg}". Try: ${names}`,
      });
      return;
    }

    if (
      isSameModel(target.id, activeModel) ||
      (target.resolvedModel !== undefined &&
        isSameModel(target.resolvedModel, activeModel))
    ) {
      ui.appendEntry({
        kind: "system",
        text: `Already using ${formatModelLabel(activeModel)}.`,
      });
      return;
    }

    try {
      await session.query.setModel(target.id);
      activeModel = target.id;
      currentSession.model = target.id;
      ui.setModel(target.id);
      ui.appendEntry({
        kind: "system",
        text: `Model switched to ${formatModelLabel(target.id)}`,
      });
    } catch (error) {
      ui.appendEntry({
        kind: "error",
        text: `Failed to switch model: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleEffort = async (effortArg?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before switching effort.",
      });
      return;
    }

    let availableLevels: readonly EffortLevel[] = EFFORT_LEVELS;
    try {
      const sdkModels = await session.query.supportedModels();
      const currentModelInfo = sdkModels.find(
        (info) =>
          isSameModel(info.value, activeModel) ||
          (info.resolvedModel !== undefined &&
            isSameModel(info.resolvedModel, activeModel))
      );
      if (currentModelInfo?.supportsEffort === false) {
        ui.appendEntry({
          kind: "system",
          text: `${formatModelLabel(activeModel)} does not support reasoning effort levels.`,
        });
        return;
      }
      if (
        currentModelInfo?.supportedEffortLevels &&
        currentModelInfo.supportedEffortLevels.length > 0
      ) {
        availableLevels = currentModelInfo.supportedEffortLevels;
      }
    } catch {
      // Fall back to all effort levels if the SDK cannot list model capabilities yet.
    }

    let target: EffortLevel | null;
    if (effortArg) {
      const parsed = parseEffortLevel(effortArg);
      if (!parsed) {
        ui.appendEntry({
          kind: "error",
          text: `Unknown effort level: "${effortArg}". Try: ${availableLevels.join(", ")}`,
        });
        return;
      }
      if (!availableLevels.includes(parsed)) {
        ui.appendEntry({
          kind: "error",
          text: `Effort level "${parsed}" is not supported by ${formatModelLabel(activeModel)}. Available: ${availableLevels.join(", ")}`,
        });
        return;
      }
      target = parsed;
    } else {
      target = await ui.requestEffortSelection(
        availableLevels,
        activeEffort,
        formatModelDisplay(activeModel)
      );
    }

    if (!target) {
      return;
    }

    if (target === activeEffort) {
      ui.appendEntry({
        kind: "system",
        text: `Already using ${activeEffort} effort.`,
      });
      return;
    }

    try {
      await session.query.applyFlagSettings({ effortLevel: target });
      activeEffort = target;
      currentSession.effort = target;
      ui.setEffort(target);
      ui.appendEntry({
        kind: "system",
        text:
          target === "max"
            ? "Effort switched to max (session only)"
            : `Effort switched to ${target}`,
      });
    } catch (error) {
      ui.appendEntry({
        kind: "error",
        text: `Failed to switch effort: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleTheme = async (themeArg?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before switching themes.",
      });
      return;
    }

    const currentTheme = getThemeName();
    let target;
    if (themeArg) {
      target = parseThemeName(themeArg);
      if (!target) {
        ui.appendEntry({
          kind: "error",
          text: `Unknown theme: "${themeArg}". Try: ${THEME_NAMES.join(", ")}`,
        });
        return;
      }
    } else {
      target = await ui.requestThemeSelection(THEME_NAMES, currentTheme);
    }

    if (!target) {
      setTheme(currentTheme);
      ui.setTheme(currentTheme);
      return;
    }

    if (target === currentTheme) {
      setTheme(target);
      ui.setTheme(target);
      ui.appendEntry({
        kind: "system",
        text: `Already using ${THEME_LABELS[target]} theme.`,
      });
      return;
    }

    setTheme(target);
    ui.setTheme(target);
    ui.appendEntry({
      kind: "system",
      text: `Theme switched to ${THEME_LABELS[target]}`,
    });

    try {
      await saveTheme(target);
    } catch (error) {
      if (!closing) {
        ui.appendEntry({
          kind: "error",
          text: `Failed to save theme preference: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  };

  const handleCost = () => {
    ui.appendEntry({
      kind: "system",
      text: formatCostReport(costState, BASE_OPTIONS.maxBudgetUsd),
    });
  };

  const handleUndo = async (undoArg?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before running /undo.",
      });
      return;
    }

    const arg = undoArg?.trim().toLowerCase();
    if (arg === "list") {
      ui.appendEntry({
        kind: "system",
        text: formatUndoList(undoStore.listCheckpoints()),
      });
      return;
    }

    if (arg && arg !== "--force" && arg !== "-f") {
      ui.appendEntry({
        kind: "error",
        text: `Unknown /undo option: "${undoArg}". Use /undo, /undo list, or /undo --force.`,
      });
      return;
    }

    const force = arg === "--force" || arg === "-f";
    const result = await undoStore.undoLatest({ force });
    if (!result) {
      ui.appendEntry({
        kind: "system",
        text: "Nothing to undo — no file edits recorded in this session.",
      });
      return;
    }

    const hasError = result.files.some((file) => file.status === "error");
    ui.appendEntry({
      kind: result.hasConflicts || hasError ? "error" : "system",
      text: formatUndoResult(result),
    });
  };

  const applyActiveCredentials = (username: string, apiKey: string) => {
    const previousSession = session;
    const nextGen = ++sessionGeneration;
    activeApiKey = apiKey;
    loggedOut = false;
    ui.setUsername(username);
    ui.setLoggedOut(false);

    closeAgentSession(previousSession);
    session = createSession(
      previousSession.mode,
      onPrompt,
      currentSession.sdkSessionId ?? undefined,
      activeModel,
      undoStore,
      activeEffort,
      activeApiKey,
      trustedFolder
    );
    processing = processSession(session, nextGen);
  };

  const handleSetup = async () => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before running /setup.",
      });
      return;
    }

    const status = getSetupStatus();
    const existingKey = status.apiKey;
    const currentTheme = getThemeName();

    const credentials = await ui.requestLogin(
      status.username ?? ui.getState().username,
      {
        title: "✳ CodeSathi Setup",
        allowEmptyApiKey: Boolean(existingKey),
        existingKeyMask: existingKey ? maskApiKey(existingKey.apiKey) : undefined,
      }
    );
    if (!credentials) {
      ui.appendEntry({ kind: "system", text: "Setup cancelled." });
      return;
    }

    const selectedTheme = await ui.requestThemeSelection(
      THEME_NAMES,
      status.theme ?? currentTheme
    );
    if (!selectedTheme) {
      setTheme(currentTheme);
      ui.setTheme(currentTheme);
      ui.appendEntry({ kind: "system", text: "Setup cancelled." });
      return;
    }

    try {
      const enteredKey = credentials.apiKey.trim();
      let finalUsername: string;
      let finalApiKey: string;
      let apiKeySourceLabel: string;

      if (enteredKey) {
        const saved = await saveCredentials(credentials.username, enteredKey);
        finalUsername = saved.username;
        finalApiKey = saved.apiKey;
        apiKeySourceLabel = `saved in ${saved.storageLabel}`;
        applyActiveCredentials(finalUsername, finalApiKey);
      } else if (existingKey) {
        finalUsername = await saveUsername(credentials.username);
        finalApiKey = existingKey.apiKey;
        apiKeySourceLabel =
          existingKey.source === "keyring"
            ? `saved in ${existingKey.storageLabel}`
            : "environment";
        if (loggedOut) {
          applyActiveCredentials(finalUsername, finalApiKey);
        } else {
          ui.setUsername(finalUsername);
        }
      } else {
        throw new Error("Anthropic API key is required to complete setup.");
      }

      await saveTheme(selectedTheme);
      setTheme(selectedTheme);
      ui.setTheme(selectedTheme);

      ui.appendEntry({
        kind: "system",
        text: [
          "Setup complete!",
          `  Username: ${finalUsername}`,
          `  API key:  ${maskApiKey(finalApiKey)} (${apiKeySourceLabel})`,
          `  Theme:    ${THEME_LABELS[selectedTheme]}`,
        ].join("\n"),
      });
    } catch (error) {
      ui.appendEntry({
        kind: "error",
        text: `Failed to save setup: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleDoctor = async () => {
    const lines = ["CodeSathi Doctor:"];
    let nodeOk = false;

    try {
      const version = await ensureNodeVersion();
      nodeOk = true;
      lines.push(`  ✔ Node.js ${version} (>= 18)`);
    } catch (error) {
      lines.push(
        `  ✗ Node.js: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    const status = getSetupStatus();
    for (const line of formatPlainSetupSummary(status)) {
      lines.push(`  ${line}`);
    }

    lines.push("");
    if (nodeOk && status.complete) {
      lines.push("All checks passed — CodeSathi is ready.");
      ui.appendEntry({ kind: "system", text: lines.join("\n") });
    } else if (!status.complete) {
      lines.push(
        `Setup is incomplete (missing: ${status.missing.join(", ")}). Run /setup to finish setup.`
      );
      ui.appendEntry({ kind: "error", text: lines.join("\n") });
    } else {
      lines.push("Environment check failed — please upgrade Node.js to 18+.");
      ui.appendEntry({ kind: "error", text: lines.join("\n") });
    }
  };

  const handleLogin = async () => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before logging in.",
      });
      return;
    }

    const credentials = await ui.requestLogin(ui.getState().username);
    if (!credentials) {
      ui.appendEntry({ kind: "system", text: "Login cancelled." });
      return;
    }

    try {
      const saved = await saveCredentials(credentials.username, credentials.apiKey);
      applyActiveCredentials(saved.username, saved.apiKey);

      ui.appendEntry({
        kind: "system",
        text: `Logged in as ${saved.username} · API key saved securely in ${saved.storageLabel}.`,
      });
    } catch (error) {
      ui.appendEntry({
        kind: "error",
        text: `Failed to save credentials: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const handleLogout = async () => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before logging out.",
      });
      return;
    }

    try {
      const storageLabel = getKeyringLabel();
      const result = await clearCredentials();
      const previousSession = session;
      sessionGeneration += 1;
      activeApiKey = undefined;
      loggedOut = true;
      clearQueuedPrompts();
      ui.setUsername(null);
      ui.setLoggedOut(true);
      closeAgentSession(previousSession);

      const envNote = result.hadEnvKey
        ? " Note: ANTHROPIC_API_KEY is also set in your environment."
        : "";
      ui.appendEntry({
        kind: "system",
        text: `Logged out · removed saved API key from ${storageLabel}.${envNote} Type /login to sign in again or /exit to quit.`,
      });
    } catch (error) {
      ui.appendEntry({
        kind: "error",
        text: `Failed to log out: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const sendPromptTurn = async (
    prompt: string,
    checkpointLabel?: string
  ): Promise<boolean> => {
    if (loggedOut) {
      ui.appendEntry({
        kind: "error",
        text: "You are logged out. Run /login to sign in with your username and API key.",
      });
      return false;
    }
    if (isTurnBusy()) return false;
    startingTurn = true;
    const gen = sessionGeneration;
    try {
      const mentions = await validateFileMentions(prompt, cwd);
      if (
        gen !== sessionGeneration ||
        closing ||
        loggedOut ||
        turnStartedAt !== null
      ) {
        return false;
      }
      if (mentions.blocked.length > 0) {
        ui.appendEntry({
          kind: "error",
          text: formatBlockedMentionsError(mentions.blocked),
        });
        return false;
      }
      if (mentions.attached.length > 0) {
        ui.appendEntry({
          kind: "system",
          text: formatAttachedMentionsNote(mentions.attached),
        });
      }
      interrupting = false;
      turnStartedAt = Date.now();
      undoStore.beginTurn(checkpointLabel ?? prompt);
      resetTurnTracking();
      ui.startTurn();
      session.inputQueue.push(prompt);
      return true;
    } finally {
      startingTurn = false;
    }
  };

  const drainQueue = async (): Promise<void> => {
    if (drainingQueue) return;
    drainingQueue = true;
    try {
      while (!closing && !loggedOut && !isTurnBusy() && queuedPrompts.length > 0) {
        const [nextPrompt, ...rest] = queuedPrompts;
        queuedPrompts = rest;
        syncQueuedPrompts();
        if (!nextPrompt) continue;
        ui.appendEntry({ kind: "user", text: nextPrompt });
        const started = await sendPromptTurn(nextPrompt);
        if (started) {
          break;
        }
      }
    } finally {
      drainingQueue = false;
    }
  };

  const handleInit = async (notes?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before running /init.",
      });
      return;
    }

    if (session.mode !== "agent") {
      ui.appendEntry({
        kind: "error",
        text: `/init needs agent mode to write ${PROJECT_MEMORY_FILE}. Switch with /mode agent (or Shift+Tab) and try again.`,
      });
      return;
    }

    if (notes) {
      const noteMentions = await validateFileMentions(notes, cwd);
      if (noteMentions.blocked.length > 0) {
        ui.appendEntry({
          kind: "error",
          text: formatBlockedMentionsError(noteMentions.blocked),
        });
        return;
      }
    }

    const baseline = await getProjectMemoryStatus(cwd);
    const existingMemoryFiles = await findExistingMemoryFiles(cwd);
    if (turnStartedAt !== null) return;

    const prompt = buildInitPrompt({
      rootExists: baseline.exists,
      existingMemoryFiles,
      extraNotes: notes,
    });

    pendingInitBaseline = baseline;
    ui.appendEntry({
      kind: "system",
      text: baseline.exists
        ? `Initializing project memory — inspecting this repo to update ${PROJECT_MEMORY_FILE}…`
        : `Initializing project memory — inspecting this repo to create ${PROJECT_MEMORY_FILE}…`,
    });
    await sendPromptTurn(prompt, notes ? `/init ${notes}` : "/init");
  };

  const handleCompact = async (focus?: string) => {
    if (isTurnBusy()) {
      ui.appendEntry({
        kind: "error",
        text: "Finish or interrupt the current turn before compacting the chat.",
      });
      return;
    }

    const hasConversation = ui
      .getState()
      .entries.some((entry) => entry.kind === "assistant" || entry.kind === "tool");
    if (!hasConversation) {
      ui.appendEntry({
        kind: "system",
        text: "Nothing to compact yet — start a conversation first.",
      });
      return;
    }

    if (focus) {
      const focusMentions = await validateFileMentions(focus, cwd);
      if (focusMentions.blocked.length > 0) {
        ui.appendEntry({
          kind: "error",
          text: formatBlockedMentionsError(focusMentions.blocked),
        });
        return;
      }
      if (turnStartedAt !== null) return;
    }

    pendingCompact = true;
    announcedCompacting = true;
    sawCompactBoundaryInTurn = false;
    ui.appendEntry({
      kind: "system",
      text: focus
        ? `Compacting conversation (focus: "${focus}") — summarizing older history…`
        : "Compacting conversation — summarizing older history to free context space…",
    });

    const prompt = focus ? `/compact ${focus}` : "/compact";
    await sendPromptTurn(prompt, focus ? `/compact ${focus}` : "/compact");
    if (turnStartedAt === null) {
      pendingCompact = false;
      announcedCompacting = false;
    }
  };

  const resumeToSession = async (loaded: SavedSession) => {
    await saveCurrentSession();

    const previousSession = session;
    sessionGeneration += 1;
    const nextGen = sessionGeneration;

    interrupting = false;
    pendingInitBaseline = null;
    pendingCompact = false;
    announcedCompacting = false;
    sawCompactBoundaryInTurn = false;
    turnStartedAt = null;
    clearQueuedPrompts();
    undoStore.clear();
    resetTurnTracking();
    archiveAndResetConversationCost();

    closeAgentSession(previousSession);

    currentSession = {
      ...loaded,
      entries: loaded.entries.slice(),
    };
    activeModel = loaded.model;
    activeEffort = loaded.effort ?? BASE_OPTIONS.effort;
    hasPersisted = true;

    session = createSession(
      loaded.mode,
      onPrompt,
      loaded.sdkSessionId ?? undefined,
      loaded.model || undefined,
      undoStore,
      activeEffort,
      activeApiKey,
      trustedFolder
    );

    ui.restoreSession({
      entries: loaded.entries,
      mode: loaded.mode,
      model: loaded.model,
      effort: activeEffort,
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
    if (isTurnBusy()) {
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
    reportClearedQueue(clearQueuedPrompts());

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
      pendingInitBaseline = null;
      pendingCompact = false;
      announcedCompacting = false;
      sawCompactBoundaryInTurn = false;
      finalizePendingTools(true, true);
      resetTurnTracking();
      turnStartedAt = null;
      undoStore.endTurn();
      ui.finishTurn();
      ui.appendEntry({
        kind: "error",
        text: `Failed to interrupt: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const shutdown = () => {
    closing = true;
    clearQueuedPrompts();
    if (ui.getState().resumePicker) {
      ui.resolveResumeSelection(null);
    }
    if (ui.getState().modePicker) {
      ui.resolveModeSelection(null);
    }
    if (ui.getState().modelPicker) {
      ui.resolveModelSelection(null);
    }
    if (ui.getState().effortPicker) {
      ui.resolveEffortSelection(null);
    }
    if (ui.getState().themePicker) {
      ui.resolveThemeSelection(null);
    }
    if (ui.getState().loginPrompt) {
      ui.resolveLogin(null);
    }
    closeAgentSession(session);
  };

  await runChatInk({
    controller: ui,
    initialHistory: promptHistory,
    onSubmit: async (line) => {
      void recordPromptHistory(line);
      if (isTurnBusy() && !isKnownSlashCommand(line)) {
        enqueuePrompt(line);
        return;
      }
      ui.appendEntry({ kind: "user", text: line });

      const slash = await handleSlashCommand(line, session, ui, verbose, {
        onResume: async (idArg) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleResume(idArg);
        },
        onClear: async () => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleClear();
        },
        onCompact: async (focus) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleCompact(focus);
        },
        onMode: async (modeArg) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleMode(modeArg);
        },
        onModel: async (modelArg) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleModel(modelArg);
        },
        onEffort: async (effortArg) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleEffort(effortArg);
        },
        onTheme: handleTheme,
        onCost: handleCost,
        onUndo: handleUndo,
        onInit: async (notes) => {
          if (loggedOut) {
            ui.appendEntry({
              kind: "error",
              text: "You are logged out. Run /login first.",
            });
            return;
          }
          await handleInit(notes);
        },
        onSetup: handleSetup,
        onDoctor: handleDoctor,
        onLogin: handleLogin,
        onLogout: handleLogout,
      });
      if (slash.handled) {
        if (slash.exit) {
          await Promise.all([saveCurrentSession(), historySaveChain]);
          shutdown();
          ui.exit();
        }
        return;
      }

      const started = await sendPromptTurn(line);
      if (!started && queuedPrompts.length > 0) {
        void drainQueue();
      }
    },
    onCycleMode: () => {
      if (loggedOut) return;
      if (isTurnBusy()) {
        ui.appendEntry({
          kind: "error",
          text: "Finish or interrupt the current turn before switching modes.",
        });
        return;
      }
      const idx = CLI_MODES.indexOf(session.mode);
      const nextMode = CLI_MODES[(idx + 1) % CLI_MODES.length] ?? "agent";
      switchMode(nextMode);
    },
    onInterrupt: () => {
      void interruptCurrentTurn();
    },
    onExit: shutdown,
  });

  await Promise.all([saveCurrentSession(), historySaveChain]);
  shutdown();
  await processing;
}