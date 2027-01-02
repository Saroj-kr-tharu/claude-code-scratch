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

export const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

const BASH_UNSET_API_KEY_PREFIX = "unset ANTHROPIC_API_KEY\n";
const POWERSHELL_UNSET_API_KEY_PREFIX =
  "[Environment]::SetEnvironmentVariable('ANTHROPIC_API_KEY', $null, 'Process')\n";

const SEARCH_TOOLS = new Set(["Glob", "Grep"]);

// NOTE: Regex command matching is a secondary defense-in-depth layer only.
// The primary security boundary is the OS sandbox configured in src/agent/sandbox.ts.
const CMD_START =
  "(?:^|[;&|(\\n]\\s*)(?:(?:sudo|command|exec|builtin|nohup|env)\\s+(?:-[a-zA-Z]+\\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=\\S*\\s+)*)*(?:(?:[a-zA-Z]:)?[\\\\/][^\\s;&|\"'`()]*[\\\\/])?";

const ENV_PROBE_NAMES = [".env", ".env.", ".env.x", ".env.local"] as const;
const MAX_SHELL_EXPAND_DEPTH = 3;
const MAX_SHELL_VARIANTS = 32;

const SHELL_WRAPPER_RE =
  /(?:^|[;&|(\n]\s*)(?:(?:sudo|command|exec|builtin|nohup|env)\s+(?:-[a-zA-Z]+\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*)*(?:(?:[a-zA-Z]:)?[\\/][^\s;&|"'`()]*[\\/])?(?:(?:ba|z|da|k|a)?sh|fish|pwsh|powershell|cmd)(?:\.exe)?\s+(?:-[a-zA-Z]*c\b|-(?:command|encodedcommand)\b|\/c\b)\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^;&|\n]+))/gi;

const EVAL_WRAPPER_RE =
  /(?:^|[;&|(\n]\s*)(?:(?:sudo|command|builtin)\s+)*eval\s+(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^;&|\n]+))/gi;

const BACKTICK_SUB_RE = /`([^`]+)`/g;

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
      `${CMD_START}git\\s+push\\b[^;&|\\n]*\\s(?:--force(?!-with-lease)|-f|\\+[^\\s;&|]+)(?=\\s|$|[;&|])`,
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

function extractDollarSubstitutions(command: string): string[] {
  const results: string[] = [];
  for (let i = 0; i < command.length - 1; i += 1) {
    if (command[i] === "$" && command[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      while (j < command.length && depth > 0) {
        if (command[j] === "(") depth += 1;
        else if (command[j] === ")") depth -= 1;
        j += 1;
      }
      if (depth === 0) {
        const inner = command.slice(i + 2, j - 1).trim();
        if (inner) results.push(inner);
      }
    }
  }
  return results;
}

function unescapeDoubleQuoted(value: string): string {
  return value.replace(/\\(["\\$`])/g, "$1");
}

function expandShellCommandVariants(command: string): string[] {
  const seen = new Set<string>();
  const queue: { text: string; depth: number }[] = [{ text: command, depth: 0 }];

  while (queue.length > 0 && seen.size < MAX_SHELL_VARIANTS) {
    const current = queue.shift()!;
    const trimmed = current.text.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);

    if (current.depth >= MAX_SHELL_EXPAND_DEPTH) continue;

    const enqueue = (raw: string | undefined, doubleQuoted = false): void => {
      if (!raw) return;
      const next = (doubleQuoted ? unescapeDoubleQuoted(raw) : raw).trim();
      if (next && !seen.has(next) && seen.size + queue.length < MAX_SHELL_VARIANTS * 2) {
        queue.push({ text: next, depth: current.depth + 1 });
      }
    };

    SHELL_WRAPPER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SHELL_WRAPPER_RE.exec(trimmed)) !== null) {
      if (match[1] !== undefined) enqueue(match[1], true);
      else if (match[2] !== undefined) enqueue(match[2], false);
      else if (match[3] !== undefined) enqueue(stripQuotes(match[3]), false);
    }

    EVAL_WRAPPER_RE.lastIndex = 0;
    while ((match = EVAL_WRAPPER_RE.exec(trimmed)) !== null) {
      if (match[1] !== undefined) enqueue(match[1], true);
      else if (match[2] !== undefined) enqueue(match[2], false);
      else if (match[3] !== undefined) enqueue(stripQuotes(match[3]), false);
    }

    BACKTICK_SUB_RE.lastIndex = 0;
    while ((match = BACKTICK_SUB_RE.exec(trimmed)) !== null) {
      enqueue(match[1], false);
    }

    for (const sub of extractDollarSubstitutions(trimmed)) {
      enqueue(sub, false);
    }
  }

  return [...seen];
}

function matchGlobCharClass(
  pattern: string,
  startIdx: number,
  ch: string
): { matched: boolean; nextIdx: number } | null {
  let i = startIdx + 1;
  if (i >= pattern.length) return null;

  let negate = false;
  if (pattern[i] === "!" || pattern[i] === "^") {
    negate = true;
    i += 1;
  }

  let matched = false;
  let hasContent = false;
  while (i < pattern.length && pattern[i] !== "]") {
    hasContent = true;
    const c = pattern[i]!;
    if (i + 2 < pattern.length && pattern[i + 1] === "-" && pattern[i + 2] !== "]") {
      const end = pattern[i + 2]!;
      if (ch >= c && ch <= end) matched = true;
      i += 3;
    } else {
      if (ch === c) matched = true;
      i += 1;
    }
  }

  if (!hasContent || i >= pattern.length) return null;
  return { matched: negate ? !matched : matched, nextIdx: i + 1 };
}

function globMatches(pattern: string, target: string): boolean {
  const p = pattern.toLowerCase();
  const t = target.toLowerCase();
  if (p.length > 128) return false;

  const memo = new Map<number, boolean>();
  const dp = (pi: number, ti: number): boolean => {
    const key = pi * (t.length + 1) + ti;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let res = false;
    if (pi === p.length) {
      res = ti === t.length;
    } else if (p[pi] === "*") {
      res = dp(pi + 1, ti) || (ti < t.length && dp(pi, ti + 1));
    } else if (ti < t.length) {
      if (p[pi] === "?" || p[pi] === t[ti]) {
        res = dp(pi + 1, ti + 1);
      } else if (p[pi] === "[") {
        const cls = matchGlobCharClass(p, pi, t[ti]!);
        if (cls) {
          res = cls.matched && dp(cls.nextIdx, ti + 1);
        } else {
          res = t[ti] === "[" && dp(pi + 1, ti + 1);
        }
      }
    }

    memo.set(key, res);
    return res;
  };

  return dp(0, 0);
}

function tokenMatchesProtectedEnvGlob(token: string): boolean {
  const cleaned = stripQuotes(token);
  if (!cleaned) return false;
  const parts = cleaned.split(/[/\\]/).filter(Boolean);
  const basename = parts[parts.length - 1] ?? "";
  if (!basename || basename.length > 128) return false;
  if (!/[*?[\]]/.test(basename)) return false;

  const lower = basename.toLowerCase();
  if (!lower.startsWith(".") && !lower.includes(".env")) {
    return false;
  }

  return ENV_PROBE_NAMES.some((probe) => globMatches(basename, probe));
}

export function commandTouchesEnvFile(command: string): boolean {
  const variants = expandShellCommandVariants(command);
  for (const variant of variants) {
    ENV_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ENV_TOKEN_RE.exec(variant)) !== null) {
      const token = match[1];
      if (token && isProtectedEnvBasename(token)) {
        return true;
      }
    }

    const tokens = variant.split(/[\s"'`=:,;(){}<>|&]+/);
    for (const token of tokens) {
      if (token && tokenMatchesProtectedEnvGlob(token)) {
        return true;
      }
    }
  }
  return false;
}

export function matchDangerousCommand(command: string): string | null {
  const variants = expandShellCommandVariants(command);
  for (const variant of variants) {
    for (const rule of DANGEROUS_COMMAND_RULES) {
      if (rule.pattern.test(variant)) {
        return rule.reason;
      }
    }
  }
  return null;
}

export function matchDeleteCommand(command: string): string | null {
  const variants = expandShellCommandVariants(command);
  for (const variant of variants) {
    for (const rule of DELETE_COMMAND_RULES) {
      if (rule.pattern.test(variant)) {
        return rule.reason;
      }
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
