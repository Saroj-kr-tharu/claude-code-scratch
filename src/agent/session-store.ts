import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { parseEffortLevel, type CliMode } from "./modes.js";
import type { ChatEntry } from "../ui/ink/chat-messages.js";

const SESSION_SCHEMA_VERSION = 1;
const SAFE_SESSION_ID = /^[a-zA-Z0-9_-]+$/;
const MAX_TITLE_LENGTH = 72;

export type SavedSession = {
  version: typeof SESSION_SCHEMA_VERSION;
  id: string;
  sdkSessionId: string | null;
  cwd: string;
  title: string;
  mode: CliMode;
  model: string;
  effort?: EffortLevel;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  lastTurnSummary: string | null;
  entries: ChatEntry[];
};

export type SavedSessionSummary = Omit<SavedSession, "entries" | "version" | "lastTurnSummary">;

export type SessionStoreOptions = {
  storeDir?: string;
};

export type ListSavedSessionsOptions = SessionStoreOptions & {
  cwd?: string;
  limit?: number;
};

export function getDefaultSessionStoreDir(): string {
  return path.join(os.homedir(), ".codesathi", "sessions");
}

function normalizeCwd(dir: string): string {
  const resolved = path.resolve(dir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isValidMode(value: unknown): value is CliMode {
  return value === "agent" || value === "ask" || value === "plan";
}

function isSavedSession(value: unknown): value is SavedSession {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.version === SESSION_SCHEMA_VERSION &&
    typeof v.id === "string" &&
    SAFE_SESSION_ID.test(v.id) &&
    (v.sdkSessionId === null || typeof v.sdkSessionId === "string") &&
    typeof v.cwd === "string" &&
    typeof v.title === "string" &&
    isValidMode(v.mode) &&
    typeof v.model === "string" &&
    (v.effort === undefined ||
      (typeof v.effort === "string" && parseEffortLevel(v.effort) !== null)) &&
    typeof v.createdAt === "number" &&
    typeof v.updatedAt === "number" &&
    typeof v.messageCount === "number" &&
    (v.lastTurnSummary === null || typeof v.lastTurnSummary === "string") &&
    Array.isArray(v.entries)
  );
}

export function createSessionDraft(params: {
  cwd?: string;
  mode: CliMode;
  model: string;
  effort?: EffortLevel;
  id?: string;
}): SavedSession {
  const now = Date.now();
  return {
    version: SESSION_SCHEMA_VERSION,
    id: params.id ?? randomUUID(),
    sdkSessionId: null,
    cwd: path.resolve(params.cwd ?? process.cwd()),
    title: "Untitled chat",
    mode: params.mode,
    model: params.model,
    effort: params.effort,
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
    lastTurnSummary: null,
    entries: [],
  };
}

export function countUserMessages(entries: ChatEntry[]): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.kind === "user" && !entry.text.trim().startsWith("/")) {
      count += 1;
    }
  }
  return count;
}

export function deriveSessionTitle(entries: ChatEntry[]): string {
  const firstUser = entries.find(
    (entry): entry is Extract<ChatEntry, { kind: "user" }> =>
      entry.kind === "user" && !entry.text.trim().startsWith("/")
  );
  if (!firstUser) return "Untitled chat";
  const singleLine = firstUser.text.replace(/\s+/g, " ").trim();
  if (!singleLine) return "Untitled chat";
  if (singleLine.length <= MAX_TITLE_LENGTH) return singleLine;
  return `${singleLine.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

export function sanitizeEntriesForSave(entries: ChatEntry[]): ChatEntry[] {
  return entries
    .filter((entry) => {
      if (entry.kind !== "user") return true;
      const trimmed = entry.text.trim();
      return !(
        trimmed === "/exit" ||
        trimmed === "/clear" ||
        trimmed === "/setup" ||
        trimmed === "/login" ||
        trimmed === "/logout" ||
        trimmed === "/resume" ||
        trimmed.startsWith("/resume ")
      );
    })
    .map((entry) => {
      if (entry.kind === "assistant" && entry.streaming) {
        return { ...entry, streaming: false };
      }
      if (
        entry.kind === "tool" &&
        (entry.status === "streaming" || entry.status === "running")
      ) {
        return {
          ...entry,
          status: "error",
          result: entry.result ?? "Interrupted",
        };
      }
      return entry;
    });
}

function toSummary(session: SavedSession): SavedSessionSummary {
  return {
    id: session.id,
    sdkSessionId: session.sdkSessionId,
    cwd: session.cwd,
    title: session.title,
    mode: session.mode,
    model: session.model,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messageCount,
  };
}

function getSessionFilePath(storeDir: string, id: string): string {
  if (!SAFE_SESSION_ID.test(id)) {
    throw new Error(`Invalid session ID: ${id}`);
  }
  return path.join(storeDir, `${id}.json`);
}

export async function saveSession(
  session: SavedSession,
  options: SessionStoreOptions = {}
): Promise<SavedSession> {
  const storeDir = options.storeDir ?? getDefaultSessionStoreDir();
  const entries = sanitizeEntriesForSave(session.entries);
  const messageCount = countUserMessages(entries);
  const title =
    session.title && session.title !== "Untitled chat"
      ? session.title
      : deriveSessionTitle(entries);

  const normalized: SavedSession = {
    ...session,
    version: SESSION_SCHEMA_VERSION,
    cwd: path.resolve(session.cwd),
    title,
    messageCount,
    updatedAt: Date.now(),
    entries,
  };

  await fs.mkdir(storeDir, { recursive: true });
  const targetPath = getSessionFilePath(storeDir, normalized.id);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fs.writeFile(tmpPath, JSON.stringify(normalized, null, 2), "utf8");
    await fs.rename(tmpPath, targetPath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }

  return normalized;
}

async function readSessionFile(filePath: string): Promise<SavedSession | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isSavedSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function listSavedSessions(
  options: ListSavedSessionsOptions = {}
): Promise<SavedSessionSummary[]> {
  const storeDir = options.storeDir ?? getDefaultSessionStoreDir();
  let fileNames: string[];
  try {
    fileNames = await fs.readdir(storeDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const targetCwd = options.cwd ? normalizeCwd(options.cwd) : null;
  const sessions: SavedSessionSummary[] = [];

  for (const name of fileNames) {
    if (!name.endsWith(".json")) continue;
    const record = await readSessionFile(path.join(storeDir, name));
    if (!record) continue;
    if (targetCwd && normalizeCwd(record.cwd) !== targetCwd) continue;
    if (record.messageCount <= 0) continue;
    sessions.push(toSummary(record));
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);

  if (typeof options.limit === "number" && options.limit >= 0) {
    return sessions.slice(0, options.limit);
  }

  return sessions;
}

export async function loadSavedSession(
  idOrPrefix: string,
  options: Omit<ListSavedSessionsOptions, "limit"> = {}
): Promise<SavedSession | null> {
  const needle = idOrPrefix.trim();
  if (!needle) return null;

  const storeDir = options.storeDir ?? getDefaultSessionStoreDir();
  const targetCwd = options.cwd ? normalizeCwd(options.cwd) : null;

  if (SAFE_SESSION_ID.test(needle)) {
    const exact = await readSessionFile(path.join(storeDir, `${needle}.json`));
    if (exact && (!targetCwd || normalizeCwd(exact.cwd) === targetCwd)) {
      return exact;
    }
  }

  const candidates = await listSavedSessions({ storeDir, cwd: options.cwd });
  const lowered = needle.toLowerCase();
  const matches = candidates.filter(
    (s) =>
      s.id.toLowerCase().startsWith(lowered) ||
      (s.sdkSessionId !== null && s.sdkSessionId.toLowerCase().startsWith(lowered))
  );

  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new Error(
      `Ambiguous session ID "${needle}" matches ${matches.length} saved chats.`
    );
  }

  const match = matches[0]!;
  return readSessionFile(path.join(storeDir, `${match.id}.json`));
}
