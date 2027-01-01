import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const HISTORY_SCHEMA_VERSION = 1;
export const DEFAULT_MAX_PROMPT_HISTORY = 500;

export type PromptHistoryFile = {
  version: typeof HISTORY_SCHEMA_VERSION;
  entries: string[];
};

export type PromptHistoryOptions = {
  filePath?: string;
  maxEntries?: number;
};

export function getDefaultPromptHistoryPath(): string {
  return path.join(os.homedir(), ".codesathi", "history.json");
}

function getHistoryFilePath(options: PromptHistoryOptions = {}): string {
  return options.filePath ?? getDefaultPromptHistoryPath();
}

function isPromptHistoryFile(value: unknown): value is PromptHistoryFile {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === HISTORY_SCHEMA_VERSION &&
    Array.isArray(record.entries) &&
    record.entries.every((item) => typeof item === "string")
  );
}

export function normalizePromptHistory(
  entries: readonly string[],
  maxEntries = DEFAULT_MAX_PROMPT_HISTORY
): string[] {
  const limit = Math.max(0, maxEntries);
  if (limit === 0) return [];

  const normalized: string[] = [];
  for (const raw of entries) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (normalized[normalized.length - 1] === trimmed) continue;
    normalized.push(trimmed);
  }

  return normalized.length > limit
    ? normalized.slice(normalized.length - limit)
    : normalized;
}

export function appendPromptHistory(
  history: readonly string[],
  value: string,
  maxEntries = DEFAULT_MAX_PROMPT_HISTORY
): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [...history];

  const limit = Math.max(0, maxEntries);
  if (limit === 0) return [];

  if (history[history.length - 1] === trimmed) {
    return history.length > limit
      ? history.slice(history.length - limit)
      : [...history];
  }

  const next = [...history, trimmed];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function loadPromptHistorySync(
  options: PromptHistoryOptions = {}
): string[] {
  try {
    const filePath = getHistoryFilePath(options);
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isPromptHistoryFile(parsed)) return [];
    return normalizePromptHistory(
      parsed.entries,
      options.maxEntries ?? DEFAULT_MAX_PROMPT_HISTORY
    );
  } catch {
    return [];
  }
}

export async function savePromptHistory(
  entries: readonly string[],
  options: PromptHistoryOptions = {}
): Promise<string[]> {
  const targetPath = getHistoryFilePath(options);
  const normalized = normalizePromptHistory(
    entries,
    options.maxEntries ?? DEFAULT_MAX_PROMPT_HISTORY
  );
  const payload: PromptHistoryFile = {
    version: HISTORY_SCHEMA_VERSION,
    entries: normalized,
  };

  await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fsp.rename(tmpPath, targetPath);
  } catch (error) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw error;
  }

  return normalized;
}
