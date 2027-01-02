import type {
  EffortLevel,
  HookCallbackMatcher,
  HookEvent,
  Options,
  PermissionMode,
} from "@anthropic-ai/claude-agent-sdk";
import { PermissionPromptHandler } from "../ui/ink/permission.js";
import { getActiveApiKey, stripApiKeyFromEnv } from "../config/credentials.js";
import { createPermissionHandler } from "./permission.js";
import { loadProjectSettings, mergeProjectSettings } from "./folder-trust.js";
import { createSafetyHooks } from "./hooks.js";
import { buildProjectMemoryAppend } from "./project-memory.js";
import { buildSandboxSettings } from "./sandbox.js";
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
  settingSources: [] as Options["settingSources"],
  settings: {
    permissions: {
      disableBypassPermissionsMode: "disable" as const,
      blockWritesOutsideWorkingDirectories: true,
    },
  },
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

export function buildSdkEnv(
  apiKey?: string,
  options?: { scrubSubprocessEnv?: boolean }
): Options["env"] {
  const env = stripApiKeyFromEnv(process.env);
  const resolvedKey = apiKey?.trim() || getActiveApiKey();
  if (resolvedKey) {
    env.ANTHROPIC_API_KEY = resolvedKey;
  }
  // Only enable Claude Code's built-in subprocess env scrubbing in agent mode,
  // where shell tools are available and permissionMode is already "default".
  // (Setting it forces permissionMode to "default", which would override
  // "dontAsk"/"plan" in ask and plan modes where shell tools are disallowed.)
  if (options?.scrubSubprocessEnv) {
    env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  }
  return env;
}

export function buildModeOptions(
  mode: CliMode,
  onPrompt?: PermissionPromptHandler,
  cwd: string = process.cwd(),
  extraHooks?: Partial<Record<HookEvent, HookCallbackMatcher[]>>,
  apiKey?: string,
  trustedFolder: boolean = false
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
  const env = buildSdkEnv(apiKey, { scrubSubprocessEnv: mode === "agent" });
  // Always keep SDK settingSources disabled so .claude/settings*.json are never loaded.
  // When the user trusts this folder, load CodeSathi's own .codesathi/settings*.json instead.
  const settingSources: Options["settingSources"] = [];
  const settings = trustedFolder
    ? mergeProjectSettings(BASE_OPTIONS.settings, loadProjectSettings(cwd))
    : BASE_OPTIONS.settings;

  switch (mode) {
    case "agent":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        settingSources,
        settings,
        env,
        hooks,
        sandbox: buildSandboxSettings(cwd),
        permissionMode: "default" satisfies PermissionMode,
        canUseTool: createPermissionHandler(onPrompt),
      };
    case "ask":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        settingSources,
        settings,
        env,
        hooks,
        permissionMode: "dontAsk" satisfies PermissionMode,
        allowedTools: [...READ_TOOLS],
        disallowedTools: [...BLOCKED_WRITE_TOOLS],
      };
    case "plan":
      return {
        ...BASE_OPTIONS,
        ...systemPromptOption,
        settingSources,
        settings,
        env,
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