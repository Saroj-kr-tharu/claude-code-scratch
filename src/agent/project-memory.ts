import { readdirSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

export const PROJECT_MEMORY_FILE = "CODESATHI.MD";
const PROJECT_MEMORY_LOWER = PROJECT_MEMORY_FILE.toLowerCase();

const ALTERNATE_MEMORY_FILES = ["CLAUDE.md", ".claude/CLAUDE.md"] as const;

export type ProjectMemoryStatus = {
  path: string;
  exists: boolean;
  mtimeMs: number | null;
};

async function statFileIfPresent(filePath: string): Promise<number | null> {
  try {
    const stats = await fs.stat(filePath);
    return stats.isFile() ? stats.mtimeMs : null;
  } catch {
    return null;
  }
}

async function resolveProjectMemoryFile(cwd: string): Promise<string | null> {
  const canonicalPath = path.join(cwd, PROJECT_MEMORY_FILE);
  if ((await statFileIfPresent(canonicalPath)) !== null) {
    return PROJECT_MEMORY_FILE;
  }
  try {
    const entries = await fs.readdir(cwd);
    const match = entries.find(
      (name) => name.toLowerCase() === PROJECT_MEMORY_LOWER
    );
    if (match && (await statFileIfPresent(path.join(cwd, match))) !== null) {
      return match;
    }
  } catch {
    // Ignore unreadable directories.
  }
  return null;
}

function resolveProjectMemoryPathSync(cwd: string): string | null {
  const canonicalPath = path.join(cwd, PROJECT_MEMORY_FILE);
  try {
    if (statSync(canonicalPath).isFile()) return canonicalPath;
  } catch {
    // Fall back to a case-insensitive match for case-sensitive filesystems.
  }
  try {
    const match = readdirSync(cwd).find(
      (name) => name.toLowerCase() === PROJECT_MEMORY_LOWER
    );
    if (!match) return null;
    const candidate = path.join(cwd, match);
    return statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

export async function getProjectMemoryStatus(
  cwd: string
): Promise<ProjectMemoryStatus> {
  const fileName = await resolveProjectMemoryFile(cwd);
  const memoryPath = path.join(cwd, fileName ?? PROJECT_MEMORY_FILE);
  const mtimeMs = fileName ? await statFileIfPresent(memoryPath) : null;
  return {
    path: memoryPath,
    exists: mtimeMs !== null,
    mtimeMs,
  };
}

export async function findExistingMemoryFiles(cwd: string): Promise<string[]> {
  const found: string[] = [];
  const rootFile = await resolveProjectMemoryFile(cwd);
  if (rootFile !== null) {
    found.push(rootFile);
  }
  for (const relPath of ALTERNATE_MEMORY_FILES) {
    const fullPath = path.join(cwd, relPath);
    if ((await statFileIfPresent(fullPath)) !== null) {
      found.push(relPath);
    }
  }
  return found;
}

export function readProjectMemorySync(cwd: string): string | null {
  const memoryPath = resolveProjectMemoryPathSync(cwd);
  if (!memoryPath) return null;
  try {
    const content = readFileSync(memoryPath, "utf8").trim();
    return content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

export function buildProjectMemoryAppend(cwd: string): string | undefined {
  const content = readProjectMemorySync(cwd);
  if (!content) return undefined;
  return `# Project Memory (${PROJECT_MEMORY_FILE})\n\nFollow these project-specific rules and conventions:\n\n${content}`;
}

export function buildInitPrompt(options: {
  rootExists: boolean;
  existingMemoryFiles?: string[];
  extraNotes?: string;
}): string {
  const { rootExists, existingMemoryFiles = [], extraNotes } = options;

  const lines: string[] = [
    rootExists
      ? `Update the existing \`${PROJECT_MEMORY_FILE}\` at the project root so it accurately captures this project's rules and conventions.`
      : `Create a \`${PROJECT_MEMORY_FILE}\` file at the project root that captures this project's rules and conventions as project memory for future coding sessions.`,
    "",
    "Follow these steps:",
    "1. Inspect the repository first using read-only tools (Glob, Grep, Read) — check manifests (e.g., package.json, tsconfig.json, pyproject.toml, Cargo.toml, go.mod), README, entry points, main source directories, and any linter/formatter/test/CI configs.",
    "2. Never read or copy secrets, API keys, or `.env` files.",
  ];

  if (rootExists) {
    lines.push(
      `3. Read the existing \`${PROJECT_MEMORY_FILE}\` first. Preserve accurate custom rules, update outdated details, remove contradictions, and fill in missing sections rather than blindly overwriting it.`
    );
  } else {
    lines.push(
      `3. Write \`${PROJECT_MEMORY_FILE}\` at the project root with concise, verified, repo-specific guidance.`
    );
  }

  const alternateFiles = existingMemoryFiles.filter(
    (f) => f !== PROJECT_MEMORY_FILE
  );
  if (alternateFiles.length > 0) {
    lines.push(
      `   Also read existing instruction file(s) (${alternateFiles.join(", ")}) so rules stay consistent and avoid duplication.`
    );
  }

  lines.push(
    "",
    `Include only sections that apply to this repo, keeping \`${PROJECT_MEMORY_FILE}\` concise and concrete (no generic advice, no unverified commands, no large code dumps):`,
    "- **Overview**: 1–2 sentences on what the project is, its runtime, and main tech stack.",
    "- **Commands**: exact install, dev, build, test, lint, and typecheck commands found in the repo (omit or note broken/missing ones accurately).",
    "- **Project layout**: brief directory/module map with key entry points.",
    "- **Rules & conventions**: language/module system, typing, naming, error handling, architecture patterns, and formatting actually used in this codebase.",
    "- **Constraints & gotchas**: important caveats, protected files, or known issues discovered while reading the repo.",
    "",
    `Only create or edit \`${PROJECT_MEMORY_FILE}\` — do not modify other project files.`,
    `When finished, respond with a brief summary of what you ${rootExists ? "updated in" : "added to"} \`${PROJECT_MEMORY_FILE}\`.`
  );

  const trimmedNotes = extraNotes?.trim();
  if (trimmedNotes) {
    lines.push("", `Additional user guidance: ${trimmedNotes}`);
  }

  return lines.join("\n");
}
