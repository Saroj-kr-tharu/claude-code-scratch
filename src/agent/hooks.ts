import type {
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
  HookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";

const SAFE_ENV_BASENAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
]);

const FILE_TOOLS = new Set([
  "Read",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
]);

const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

const BASH_UNSET_API_KEY_PREFIX = "unset ANTHROPIC_API_KEY\n";
const POWERSHELL_UNSET_API_KEY_PREFIX =
  "[Environment]::SetEnvironmentVariable('ANTHROPIC_API_KEY', $null, 'Process')\n";

const SEARCH_TOOLS = new Set(["Glob", "Grep"]);

const CMD_START = "(?:^|[;&|(\\n]\\s*|(?:\\bsudo\\s+))";

const DANGEROUS_TARGET =
  "(?:\\/\\*?|\\\\\\*?|~\\/?\\*?|\\$\\{?HOME\\}?\\/?\\*?|\\$env:USERPROFILE[\\\\/]?|\\.[\\\\/]?|\\.\\.[\\\\/]?|\\.[\\\\/]\\*|\\*|[a-zA-Z]:[\\\\/]?\\*?|\\/(?:etc|usr|bin|sbin|var|boot|sys|proc|lib|root)(?=[\\\\/\\s\"'`;|&)]|$)|[a-zA-Z]:[\\\\/](?:Windows|Program Files|Users)(?=[\\\\/\\s\"'`;|&)]|$))(?=$|[\\s\"'`;|&)])";

const ENV_TOKEN_RE =
  /(?:^|[\s"'`=:,;()[\]{}/\\<>])(\.env(?:\.[a-z0-9_*-]+|\*)?)(?=$|[\s"'`=:,;()[\]{}&|<>])/gi;

const DANGEROUS_COMMAND_RULES: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: new RegExp(
      `${CMD_START}rm\\b[^;&|\\n]*?(?:\\s-(?:[a-zA-Z]*[rR][a-zA-Z]*)|\\s--recursive)\\b[^;&|\\n]*?\\s+["']?${DANGEROUS_TARGET}`,
      "i"
    ),
    reason: "Recursive deletion targeting a root, home, current, parent, or wildcard path",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:remove-item|ri|rmdir|rd|del|erase)\\b[^;&|\\n]*?(?:\\s-(?:recurse|r)\\b|\\s\\/s\\b)[^;&|\\n]*?\\s+(?:-path\\s+)?["']?${DANGEROUS_TARGET}`,
      "i"
    ),
    reason: "Recursive deletion targeting a root, home, current, parent, or wildcard path",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:remove-item|ri|rmdir|rd|del|erase)\\b[^;&|\\n]*?\\s+(?:-path\\s+)?["']?${DANGEROUS_TARGET}[^;&|\\n]*?(?:\\s-(?:recurse|r)\\b|\\s\\/s\\b)`,
      "i"
    ),
    reason: "Recursive deletion targeting a root, home, current, parent, or wildcard path",
  },
  {
    pattern: new RegExp(`${CMD_START}mkfs(?:\\.[a-z0-9]+)?\\b`, "i"),
    reason: "Filesystem formatting command (mkfs)",
  },
  {
    pattern: new RegExp(`${CMD_START}(?:fdisk|diskpart)\\b`, "i"),
    reason: "Disk partitioning command",
  },
  {
    pattern: new RegExp(`${CMD_START}format\\s+[a-zA-Z]:`, "i"),
    reason: "Drive formatting command",
  },
  {
    pattern: new RegExp(`${CMD_START}dd\\b[^;&|\\n]*\\bif=`, "i"),
    reason: "Raw disk/block write command (dd)",
  },
  {
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    reason: "Fork bomb detected",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:shutdown|reboot|halt|poweroff|stop-computer|restart-computer)\\b`,
      "i"
    ),
    reason: "System power/shutdown command",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:curl|wget)\\b[^|\\n]*\\|\\s*(?:sudo\\s+)?(?:sh|bash|zsh|pwsh|powershell)\\b`,
      "i"
    ),
    reason: "Piping remote script directly into a shell",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:irm|iwr|invoke-restmethod|invoke-webrequest)\\b[^|\\n]*\\|\\s*(?:iex|invoke-expression)\\b`,
      "i"
    ),
    reason: "Piping remote script directly into Invoke-Expression",
  },
  {
    pattern: new RegExp(
      `${CMD_START}chmod\\b[^;&|\\n]*\\s-R\\b[^;&|\\n]*\\s777\\s+["']?(?:\\/|~|\\.|\\*)(?=$|[\\s"'\`;|&)])`,
      "i"
    ),
    reason: "Recursive chmod 777 on a broad or root path",
  },
  {
    pattern: new RegExp(
      `${CMD_START}git\\s+push\\b[^;&|\\n]*\\s(?:--force(?!-with-lease)|-f)(?=\\s|$)`,
      "i"
    ),
    reason: "Force-pushing to git can overwrite remote history",
  },
  {
    pattern: new RegExp(`${CMD_START}git\\s+reset\\s+--hard\\b`, "i"),
    reason: "git reset --hard discards uncommitted changes",
  },
  {
    pattern: new RegExp(
      `${CMD_START}git\\s+clean\\b[^;&|\\n]*\\s(?:-[a-zA-Z]*f[a-zA-Z]*|--force)(?=\\s|$)`,
      "i"
    ),
    reason: "git clean -f permanently deletes untracked files",
  },
];

const DELETE_COMMAND_RULES: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: new RegExp(`${CMD_START}git\\s+rm\\b`, "i"),
    reason: "Removes tracked files (git rm)",
  },
  {
    pattern: new RegExp(
      `${CMD_START}(?:(?:npx|pnpx|pnpm\\s+(?:exec|dlx))\\s+)?rimraf\\b`,
      "i"
    ),
    reason: "Deletes files or directories (rimraf)",
  },
  {
    pattern: new RegExp(`${CMD_START}(?:rm|rmdir|unlink|shred)\\b`, "i"),
    reason: "Deletes files or directories",
  },
  {
    pattern: new RegExp(`${CMD_START}(?:del|erase|rd)\\b`, "i"),
    reason: "Deletes files or directories",
  },
  {
    pattern: new RegExp(`${CMD_START}(?:remove-item|ri)\\b`, "i"),
    reason: "Deletes files or directories (Remove-Item)",
  },
  {
    pattern: new RegExp(`${CMD_START}find\\b[^;&|\\n]*\\s-delete\\b`, "i"),
    reason: "Deletes matching files (find -delete)",
  },
];

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isProtectedEnvBasename(name: string): boolean {
  const lower = name.toLowerCase();
  if (SAFE_ENV_BASENAMES.has(lower)) return false;
  return lower === ".env" || lower.startsWith(".env.") || lower === ".env*";
}

export function isEnvFilePath(filePath: string): boolean {
  const cleaned = stripQuotes(filePath);
  if (!cleaned) return false;
  const parts = cleaned.split(/[/\\]/).filter(Boolean);
  const basename = parts[parts.length - 1] ?? "";
  return isProtectedEnvBasename(basename);
}

export function commandTouchesEnvFile(command: string): boolean {
  ENV_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ENV_TOKEN_RE.exec(command)) !== null) {
    const token = match[1];
    if (token && isProtectedEnvBasename(token)) {
      return true;
    }
  }
  return false;
}

export function matchDangerousCommand(command: string): string | null {
  for (const rule of DANGEROUS_COMMAND_RULES) {
    if (rule.pattern.test(command)) {
      return rule.reason;
    }
  }
  return null;
}

export function matchDeleteCommand(command: string): string | null {
  for (const rule of DELETE_COMMAND_RULES) {
    if (rule.pattern.test(command)) {
      return rule.reason;
    }
  }
  return null;
}

export function stripApiKeyFromShellCommand(
  toolName: string,
  command: string
): string {
  if (toolName === "Bash") {
    if (command.startsWith(BASH_UNSET_API_KEY_PREFIX)) return command;
    return `${BASH_UNSET_API_KEY_PREFIX}${command}`;
  }
  if (toolName === "PowerShell") {
    if (command.startsWith(POWERSHELL_UNSET_API_KEY_PREFIX)) return command;
    return `${POWERSHELL_UNSET_API_KEY_PREFIX}${command}`;
  }
  return command;
}

function deny(reason: string): HookJSONOutput {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  };
}

function ask(
  reason: string,
  updatedInput?: Record<string, unknown>
): HookJSONOutput {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: reason,
      ...(updatedInput ? { updatedInput } : {}),
    },
  };
}

export const safetyPreToolUseHook: HookCallback = async (input) => {
  if (input.hook_event_name !== "PreToolUse") {
    return {};
  }

  const toolName = input.tool_name;
  const toolInput = (input.tool_input ?? {}) as Record<string, unknown>;

  if (FILE_TOOLS.has(toolName)) {
    const filePath = String(toolInput.file_path ?? toolInput.notebook_path ?? "");
    if (filePath && isEnvFilePath(filePath)) {
      return deny(
        `Blocked: ${toolName} cannot access protected environment file (${filePath}).`
      );
    }
    return {};
  }

  if (SEARCH_TOOLS.has(toolName)) {
    const targetPath = String(toolInput.path ?? "");
    if (targetPath && isEnvFilePath(targetPath)) {
      return deny(
        `Blocked: ${toolName} cannot search protected environment file (${targetPath}).`
      );
    }
    const filePattern = String(
      toolName === "Glob" ? (toolInput.pattern ?? "") : (toolInput.glob ?? "")
    );
    if (filePattern && isEnvFilePath(filePattern)) {
      return deny(
        `Blocked: ${toolName} pattern targets a protected environment file (${filePattern}).`
      );
    }
    return {};
  }

  if (SHELL_TOOLS.has(toolName)) {
    const command = String(toolInput.command ?? "");
    if (!command.trim()) return {};

    if (commandTouchesEnvFile(command)) {
      return deny(
        "Blocked: shell command references a protected .env file."
      );
    }

    const dangerousReason = matchDangerousCommand(command);
    if (dangerousReason) {
      return deny(`Blocked dangerous command: ${dangerousReason}.`);
    }

    const sanitizedCommand = stripApiKeyFromShellCommand(toolName, command);
    const updatedInput =
      sanitizedCommand !== command
        ? { ...toolInput, command: sanitizedCommand }
        : undefined;

    const deleteReason = matchDeleteCommand(command);
    if (deleteReason) {
      return ask(`Confirm delete command: ${deleteReason}.`, updatedInput);
    }

    if (updatedInput) {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          updatedInput,
        },
      };
    }
  }

  return {};
};

export function createSafetyHooks(): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return {
    PreToolUse: [
      {
        matcher: "Bash|PowerShell|Read|Edit|MultiEdit|Write|NotebookEdit|Grep|Glob",
        hooks: [safetyPreToolUseHook],
        onFailure: "block",
      },
    ],
  };
}
