import fs from "node:fs";
import path from "node:path";
import type { SandboxSettings } from "@anthropic-ai/claude-agent-sdk";
import { isEnvFilePath } from "./hooks.js";

const IGNORED_SCAN_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".next",
  ".turbo",
  "coverage",
]);

const DEFAULT_ENV_BASENAMES = [
  ".env",
  ".env.local",
  ".env.development",
  ".env.development.local",
  ".env.production",
  ".env.production.local",
  ".env.test",
  ".env.test.local",
] as const;

const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_ENTRIES = 5000;

export function findProtectedEnvPaths(cwd: string): string[] {
  const root = path.resolve(cwd);
  const found = new Set<string>();

  for (const basename of DEFAULT_ENV_BASENAMES) {
    found.add(path.join(root, basename));
  }

  let visited = 0;

  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_ENTRIES) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (visited >= MAX_SCAN_ENTRIES) {
        return;
      }
      visited += 1;

      if (entry.isSymbolicLink()) {
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_SCAN_DIRS.has(entry.name)) {
          walk(fullPath, depth + 1);
        }
        continue;
      }

      if (entry.isFile() && isEnvFilePath(entry.name)) {
        found.add(fullPath);
      }
    }
  };

  walk(root, 0);
  return [...found];
}

export function getSandboxFallbackWarning(
  platform: NodeJS.Platform = process.platform
): string | null {
  if (platform !== "win32") {
    return null;
  }
  return (
    "CodeSathi notice: OS sandboxing is unavailable on this Windows session, so agent mode commands may run without OS-level isolation. " +
    "CodeSathi is still protecting you with per-command approval (no 'Always allow' for Bash, PowerShell, or delete commands), " +
    "command safety filters, and .env / API key protection. " +
    "For full OS-level sandboxing, run CodeSathi in WSL2, Linux, or macOS."
  );
}

export function buildSandboxSettings(
  cwd: string,
  platform: NodeJS.Platform = process.platform
): SandboxSettings {
  const protectedEnvPaths = findProtectedEnvPaths(cwd);

  return {
    enabled: true,
    // Fail closed on macOS/Linux/WSL where OS sandboxing is supported; allow graceful
    // fallback on Windows where the SDK's native sandbox may be feature-gated off.
    failIfUnavailable: platform !== "win32",
    // Keep interactive approval enabled even for sandboxed commands.
    autoAllowBashIfSandboxed: false,
    // Completely disable the dangerouslyDisableSandbox escape hatch.
    allowUnsandboxedCommands: false,
    filesystem: {
      denyRead: protectedEnvPaths,
      denyWrite: protectedEnvPaths,
    },
    credentials: {
      // Blocks known credential stores (~/.ssh private keys, ~/.aws, ~/.gnupg, etc.).
      // Note: on Linux/WSL this preset does not apply while CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1;
      // filesystem.denyRead and credentials.files/envVars still apply.
      preset: "standard",
      files: protectedEnvPaths.map((filePath) => ({
        path: filePath,
        mode: "deny" as const,
      })),
      envVars: [
        {
          name: "ANTHROPIC_API_KEY",
          mode: "deny" as const,
        },
      ],
    },
  };
}
