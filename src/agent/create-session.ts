import { query, type Query } from "@anthropic-ai/claude-agent-sdk";
import { buildModeOptions, type CliMode } from "./modes.js";
import { InputQueue } from "./input-queue.js";
import { Agent } from "node:http";

export type AgentSession = {
    query: Query;
    inputQueue: InputQueue; 
    mode: CliMode
}

export function createSession(mode: CliMode): AgentSession {
    const inputQueue = new InputQueue();
    const agentQuery = query({
        prompt: inputQueue.generator(),
        options: buildModeOptions(mode)
    })
    return {query: agentQuery, inputQueue, mode}
}

