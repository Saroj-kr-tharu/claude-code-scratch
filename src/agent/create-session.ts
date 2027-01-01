import { query, type Query } from "@anthropic-ai/claude-agent-sdk";
import { buildModeOptions, type CliMode } from "./modes.js";
import { InputQueue } from "./input-queue.js";
import { PermissionPromptHandler } from "../ui/ink/permission.js";


export type AgentSession = {
  query: Query;
  inputQueue: InputQueue;
  mode: CliMode;
};

export function createSession(
  mode: CliMode,
  onPrompt?: PermissionPromptHandler
): AgentSession {
  const inputQueue = new InputQueue();
  const agentQuery = query({
    prompt: inputQueue.generator(),
    options: buildModeOptions(mode, onPrompt),
  });
  return { query: agentQuery, inputQueue, mode };
}