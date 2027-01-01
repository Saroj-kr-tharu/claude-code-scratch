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
  onPrompt?: PermissionPromptHandler,
  resumeSessionId?: string,
  model?: string
): AgentSession {
  const inputQueue = new InputQueue();
  const options = buildModeOptions(mode, onPrompt);
  if (resumeSessionId) {
    options.resume = resumeSessionId;
  }
  if (model) {
    options.model = model;
  }
  const agentQuery = query({
    prompt: inputQueue.generator(),
    options,
  });
  return { query: agentQuery, inputQueue, mode };
}