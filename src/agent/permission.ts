import { select } from "@inquirer/prompts";
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
} from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import { startSpinner, stopSpinner } from "../ui/spinner.js";
import { PermissionPromptChoice, PermissionPromptHandler } from "../ui/ink/permission.js";
import { matchDeleteCommand } from "./hooks.js";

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
  input: Record<string, unknown>
): string {
  if (toolName === "Bash") {
    return chalk.yellow(`$ ${String(input.command ?? "")}`);
  }
  if (toolName === "PowerShell") {
    return chalk.yellow(`PS> ${String(input.command ?? "")}`);
  }
  if (toolName === "Edit") {
    const file = String(input.file_path ?? "");
    const oldStr = String(input.old_string ?? "").slice(0, 160);
    const newStr = String(input.new_string ?? "").slice(0, 160);
    return [
      chalk.cyan(`File: ${file}`),
      chalk.red(`- ${oldStr}`),
      chalk.green(`+ ${newStr}`),
    ].join("\n");
  }
  if (toolName === "Write") {
    const file = String(input.file_path ?? "");
    const preview = String(input.content ?? "").slice(0, 240);
    return `${chalk.cyan(`File: ${file}`)}\n${chalk.dim(preview)}`;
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
    const isDeleteCmd =
      (toolName === "Bash" || toolName === "PowerShell") &&
      matchDeleteCommand(String(input.command ?? "")) !== null;

    if (!isDeleteCmd && alwaysAllowedTools.has(toolName)) {
      return { behavior: "allow" };
    }
    if (!PROMPT_TOOLS.has(toolName)) {
      return { behavior: "allow" };
    }

    return withPromptLock(async () => {
      if (!isDeleteCmd && alwaysAllowedTools.has(toolName)) {
        return { behavior: "allow" };
      }
      if (options.signal.aborted) {
        return { behavior: "deny", message: "Permission prompt aborted" };
      }

      const header =
        isDeleteCmd
          ? options.decisionReason ?? `Confirm delete command (${toolName})?`
          : options.title ?? `Allow ${toolName}?`;
      const preview = formatToolPreview(toolName, input);

      let choice: PermissionPromptChoice;
      if (onPrompt) {
        choice = await onPrompt({
          toolName,
          title: header,
          preview,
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
          if (!isDeleteCmd) {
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
        // Never persist session-wide allow when prompted for a delete command
        if (isDeleteCmd) {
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