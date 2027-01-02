import { select } from "@inquirer/prompts";
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
} from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { buildDiffPreview, formatDiffAnsi, type DiffPreview } from "../ui/diff.js";
import { startSpinner, stopSpinner } from "../ui/spinner.js";
import { PermissionPromptChoice, PermissionPromptHandler } from "../ui/ink/permission.js";
import { matchDeleteCommand, SHELL_TOOLS } from "./hooks.js";

type PermissionChoice = "allow" | "deny" | "always";

const PROMPT_TOOLS = new Set([
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "Bash",
  "PowerShell",
]);

// Serializes interactive prompts if the model emits multiple tool calls in one turn
let promptLock: Promise<void> = Promise.resolve();

function withPromptLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = promptLock.then(fn, fn);
  promptLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function formatToolPreview(
  toolName: string,
  input: Record<string, unknown>,
  diff?: DiffPreview | null
): string {
  if (toolName === "Bash") {
    return chalk.yellow(`$ ${String(input.command ?? "")}`);
  }
  if (toolName === "PowerShell") {
    return chalk.yellow(`PS> ${String(input.command ?? "")}`);
  }
  if (diff) {
    return formatDiffAnsi(diff, { maxLines: 40 });
  }
  return chalk.dim(JSON.stringify(input, null, 2).slice(0, 300));
}

function buildAlwaysAllowUpdates(
  toolName: string,
  suggestions?: PermissionUpdate[]
): PermissionUpdate[] {
  // Keep rules scoped to this session so they don't silently modify settings files.
  // Remove `.map(...)` if you want SDK-suggested persistence (e.g. localSettings).
  if (suggestions && suggestions.length > 0) {
    return suggestions.map((s) => ({ ...s, destination: "session" }));
  }

  return [
    {
      type: "addRules",
      rules: [{ toolName }],
      behavior: "allow",
      destination: "session",
    },
  ];
}


export function createPermissionHandler(
  onPrompt?: PermissionPromptHandler
): CanUseTool {
  const alwaysAllowedTools = new Set<string>();

  return async (toolName, input, options): Promise<PermissionResult> => {
    const isShellTool = SHELL_TOOLS.has(toolName);
    const isDeleteCmd =
      isShellTool &&
      matchDeleteCommand(String(input.command ?? "")) !== null;
    // Never allow session-wide blanket approval for shell or delete commands.
    // Shell commands are always OS-sandboxed and require per-command approval.
    const canAlwaysAllow = !isShellTool && !isDeleteCmd;

    if (canAlwaysAllow && alwaysAllowedTools.has(toolName)) {
      return { behavior: "allow" };
    }
    if (!PROMPT_TOOLS.has(toolName)) {
      return { behavior: "allow" };
    }

    return withPromptLock(async () => {
      if (canAlwaysAllow && alwaysAllowedTools.has(toolName)) {
        return { behavior: "allow" };
      }
      if (options.signal.aborted) {
        return { behavior: "deny", message: "Permission prompt aborted" };
      }

      const header =
        isDeleteCmd
          ? options.decisionReason ?? `Confirm delete command (${toolName})?`
          : options.title ?? `Allow ${toolName}?`;
      const diff = buildDiffPreview(toolName, input) ?? undefined;
      const preview = formatToolPreview(toolName, input, diff);

      let choice: PermissionPromptChoice;
      if (onPrompt) {
        choice = await onPrompt({
          toolName,
          title: header,
          preview,
          diff,
          canAlwaysAllow,
          signal: options.signal,
        });
      } else {
        stopSpinner();
        console.log(`\n${chalk.bold.yellow("⚠ Permission required")}`);
        if (preview) console.log(preview);
        try {
          const choices: { name: string; value: PermissionPromptChoice }[] = [
            { name: "Yes", value: "allow" },
            { name: "No", value: "deny" },
          ];
          if (canAlwaysAllow) {
            choices.push({
              name: `Always allow ${toolName} (this session)`,
              value: "always",
            });
          }
          choice = await select<PermissionPromptChoice>(
            {
              message: header,
              choices,
              default: isDeleteCmd ? "deny" : "allow",
            },
            { signal: options.signal }
          );
        } catch {
          return { behavior: "deny", message: "User cancelled permission prompt" };
        } finally {
          startSpinner("Agent working…");
        }
      }

      if (choice === "allow") return { behavior: "allow" };
      if (choice === "always") {
        // Never persist session-wide allow for shell or delete commands
        if (!canAlwaysAllow) {
          return { behavior: "allow" };
        }
        alwaysAllowedTools.add(toolName);
        return {
          behavior: "allow",
          updatedPermissions: buildAlwaysAllowUpdates(toolName, options.suggestions),
        };
      }
      return { behavior: "deny", message: `User denied ${toolName}` };
    });
  };
}