import type {
  EffortLevel,
  HookCallbackMatcher,
  HookEvent,
  Options,
  PermissionMode,
} from "@anthropic-ai/claude-agent-sdk";
import { PermissionPromptHandler } from "../ui/ink/permission.js";
import { createPermissionHandler } from "./permission.js";
import { createSafetyHooks } from "./hooks.js";
import { buildProjectMemoryAppend } from "./project-memory.js";
import { mergeHooks } from "./undo-store.js";
// import {
//   createPermissionHandler,
//   type PermissionPromptHandler,
// } from "./permission.js";

export type CliMode = "agent" | "ask" | "plan";

const READ_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"] as const;
const BLOCKED_WRITE_TOOLS = [
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "Bash",
  "PowerShell",
] as const;

export const BASE_OPTIONS = {
  model: "haiku",
  maxTurns: 25,
  maxBudgetUsd: 2.0,
  effort: "medium" as const,
  settingSources: ["project"] as Options["settingSources"],
  includePartialMessages: true,
  hooks: createSafetyHooks(),
};

export function cliModeToPermissionMode(mode: CliMode): PermissionMode {
  switch (mode) {
    case "agent":
      return "default";
    case "ask":
      return "dontAsk";
    case "plan":
      return "plan";
  }
}

export function buildModeOptions(
  mode: CliMode,
  onPrompt?: PermissionPromptHandler,
  cwd: string = process.cwd(),
  extraHooks?: Partial<Record<HookEvent, HookCallbackMatcher[]>>
): Options {
  const memoryAppend = buildProjectMemoryAppend(cwd);
  const systemPromptOption: Partial<Pick<Options, "systemPrompt">> =
    memoryAppend
      ? {
          systemPrompt: {
            type: "preset",
            preset: "claude_code",
            append: memoryAppend,
          },
        }
      : {};
  const hooks = extraHooks
    ? mergeHooks(BASE_OPTIONS.hooks, extraHooks)
    : BASE_OPTIONS.hooks;

  switch (mode) {
    case "agent":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        hooks,
        permissionMode: "default" satisfies PermissionMode,
        canUseTool: createPermissionHandler(onPrompt),
      };
    case "ask":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        hooks,
        permissionMode: "dontAsk" satisfies PermissionMode,
        allowedTools: [...READ_TOOLS],
        disallowedTools: [...BLOCKED_WRITE_TOOLS],
      };
    case "plan":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        hooks,
        permissionMode: "plan" satisfies PermissionMode,
        allowedTools: [...READ_TOOLS],
        disallowedTools: [...BLOCKED_WRITE_TOOLS],
      };
  }
}

export function parseCliMode(value: string): CliMode | null {
  if (value === "agent" || value === "ask" || value === "plan") {
    return value;
  }
  return null;
}

export function parseEffortLevel(value: string): EffortLevel | null {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "low" ||
    normalized === "medium" ||
    normalized === "high" ||
    normalized === "xhigh" ||
    normalized === "max"
  ) {
    return normalized;
  }
  return null;
}