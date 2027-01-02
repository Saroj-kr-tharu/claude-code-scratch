import { query, type EffortLevel, type Query } from "@anthropic-ai/claude-agent-sdk";
import { buildModeOptions, type CliMode } from "./modes.js";
import { InputQueue } from "./input-queue.js";
import { createUndoHooks, type UndoStore } from "./undo-store.js";
import { PermissionPromptHandler } from "../ui/ink/permission.js";


export type AgentSession = {
  query: Query;
  inputQueue: InputQueue;
  mode: CliMode;
};

export function createSession(
  mode: CliMode,
  onPrompt?: PermissionPromptHandler,
  resumeSessionId?: string,
  model?: string,
  undoStore?: UndoStore,
  effort?: EffortLevel,
  apiKey?: string,
  trustedFolder: boolean = false
): AgentSession {
  const inputQueue = new InputQueue();
  const extraHooks = undoStore ? createUndoHooks(undoStore) : undefined;
  const options = buildModeOptions(
    mode,
    onPrompt,
    process.cwd(),
    extraHooks,
    apiKey,
    trustedFolder
  );
  if (resumeSessionId) {
    options.resume = resumeSessionId;
  }
  if (model) {
    options.model = model;
  }
  if (effort) {
    options.effort = effort;
  }
  const agentQuery = query({
    prompt: inputQueue.generator(),
    options,
  });
  return { query: agentQuery, inputQueue, mode };
}