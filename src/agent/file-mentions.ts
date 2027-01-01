import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isEnvFilePath } from "./hooks.js";

export type BlockedMentionReason = "env_file" | "outside_project";

export type BlockedFileMention = {
  raw: string;
  normalized: string;
  reason: BlockedMentionReason;
  detail: string;
};

export type FileMentionValidationResult = {
  attached: string[];
  blocked: BlockedFileMention[];
};

const AT_MENTION_RE =
  /(?<=^|[^A-Za-z0-9._+-])@(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`,;()[\]{}<>@]+))/g;

const TRAILING_DELIM_RE = /[,;:!?)\]}]+$/;
const LINE_SUFFIX_RE = /(?:#[A-Za-z0-9_-]*|:\d+(?:[:-]\d+)?)$/;

function stripTrailingPunctuation(token: string): string {
  let cleaned = token.replace(TRAILING_DELIM_RE, "");
  while (
    cleaned.endsWith(".") &&
    cleaned !== "." &&
    cleaned !== ".." &&
    !cleaned.endsWith("/..") &&
    !cleaned.endsWith("\\..")
  ) {
    cleaned = cleaned.slice(0, -1).replace(TRAILING_DELIM_RE, "");
  }
  return cleaned;
}

function cleanMentionToken(token: string, wasQuoted: boolean): string {
  let cleaned = token.trim();
  if (!wasQuoted) {
    cleaned = stripTrailingPunctuation(cleaned);
  }
  cleaned = cleaned.replace(LINE_SUFFIX_RE, "");
  if (!wasQuoted) {
    cleaned = stripTrailingPunctuation(cleaned);
  }
  return cleaned;
}

function expandHomePrefix(filePath: string): string {
  if (filePath === "~") {
    return os.homedir();
  }
  if (filePath.startsWith("~/") || filePath.startsWith("~\\")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

function normalizeForCompare(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const rel = path.relative(
    normalizeForCompare(rootDir),
    normalizeForCompare(targetPath)
  );
  const escapes =
    rel === ".." ||
    rel.startsWith(`..${path.sep}`) ||
    rel.startsWith("../") ||
    path.isAbsolute(rel);
  return rel === "" || !escapes;
}

function hasProtectedEnvSegment(filePath: string): boolean {
  const parts = filePath.split(/[/\\]/).filter(Boolean);
  for (const part of parts) {
    if (isEnvFilePath(part)) {
      return true;
    }
  }
  return false;
}

function toDisplayRelativePath(rootDir: string, targetPath: string): string {
  const rel = path.relative(rootDir, targetPath);
  if (!rel) return ".";
  return rel.split(path.sep).join("/");
}

async function resolveRealPathIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.realpath(filePath);
  } catch {
    return null;
  }
}

export function extractFileMentions(text: string): string[] {
  AT_MENTION_RE.lastIndex = 0;
  const seen = new Set<string>();
  const mentions: string[] = [];

  let match: RegExpExecArray | null;
  while ((match = AT_MENTION_RE.exec(text)) !== null) {
    const doubleQuoted = match[1];
    const singleQuoted = match[2];
    const unquoted = match[3];
    const raw = doubleQuoted ?? singleQuoted ?? unquoted ?? "";
    const wasQuoted = doubleQuoted !== undefined || singleQuoted !== undefined;
    const cleaned = cleanMentionToken(raw, wasQuoted);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    mentions.push(cleaned);
  }

  return mentions;
}

export async function validateFileMentions(
  text: string,
  cwd: string = process.cwd()
): Promise<FileMentionValidationResult> {
  const mentions = extractFileMentions(text);
  if (mentions.length === 0) {
    return { attached: [], blocked: [] };
  }

  const rootResolved = path.resolve(cwd);
  const rootReal = (await resolveRealPathIfExists(rootResolved)) ?? rootResolved;

  const attached: string[] = [];
  const attachedSeen = new Set<string>();
  const blocked: BlockedFileMention[] = [];

  for (const raw of mentions) {
    const expanded = expandHomePrefix(raw);
    const resolved = path.resolve(rootResolved, expanded);

    if (
      isEnvFilePath(expanded) ||
      isEnvFilePath(resolved) ||
      hasProtectedEnvSegment(expanded)
    ) {
      blocked.push({
        raw: `@${raw}`,
        normalized: raw,
        reason: "env_file",
        detail: "protected .env files cannot be attached",
      });
      continue;
    }

    if (!isInsideRoot(rootResolved, resolved)) {
      blocked.push({
        raw: `@${raw}`,
        normalized: raw,
        reason: "outside_project",
        detail: "path is outside the project directory",
      });
      continue;
    }

    const realTarget = await resolveRealPathIfExists(resolved);
    if (realTarget !== null) {
      if (isEnvFilePath(realTarget) || hasProtectedEnvSegment(path.relative(rootReal, realTarget))) {
        blocked.push({
          raw: `@${raw}`,
          normalized: raw,
          reason: "env_file",
          detail: "target resolves to a protected .env file",
        });
        continue;
      }

      if (!isInsideRoot(rootReal, realTarget)) {
        blocked.push({
          raw: `@${raw}`,
          normalized: raw,
          reason: "outside_project",
          detail: "target resolves outside the project directory",
        });
        continue;
      }

      try {
        const stats = await fs.stat(realTarget);
        if (stats.isFile()) {
          const display = toDisplayRelativePath(rootReal, realTarget);
          if (!attachedSeen.has(display)) {
            attachedSeen.add(display);
            attached.push(display);
          }
        }
      } catch {
        // Ignore unreadable/vanished files after realpath check.
      }
    }
  }

  return { attached, blocked };
}

export function formatBlockedMentionsError(
  blocked: readonly BlockedFileMention[]
): string {
  const lines = blocked.map((item) => `  ${item.raw} — ${item.detail}`);
  return `Blocked file mention${blocked.length === 1 ? "" : "s"}:\n${lines.join("\n")}`;
}

export function formatAttachedMentionsNote(
  attached: readonly string[]
): string {
  return `Attached: ${attached.join(", ")}`;
}
