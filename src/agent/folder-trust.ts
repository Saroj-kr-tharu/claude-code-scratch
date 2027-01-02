import { select } from "@inquirer/prompts";
import type { Settings } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TRUST_SCHEMA_VERSION = 1;
const MAX_SETTINGS_INSPECT_BYTES = 256 * 1024;
const PROJECT_SETTINGS_RELATIVE_PATHS = [
  path.join(".codesathi", "settings.json"),
  path.join(".codesathi", "settings.local.json"),
] as const;

const SENSITIVE_SETTINGS_KEYS = new Set([
  "hooks",
  "permissions",
  "env",
  "apiKeyHelper",
  "statusLine",
  "mcpServers",
  "enabledMcpjsonServers",
  "enableAllProjectMcpServers",
]);

export type TrustedFoldersFile = {
  version: typeof TRUST_SCHEMA_VERSION;
  folders: string[];
};

export type TrustStoreOptions = {
  filePath?: string;
};

export type DetectedProjectSettings = {
  path: string;
  keys: string[];
  parseError: boolean;
};

export type FolderTrustChoice = "trust" | "session" | "deny";

export type FolderTrustResult = {
  trusted: boolean;
  cancelled: boolean;
  remembered: boolean;
  detectedSettings: DetectedProjectSettings[];
};

export type FolderTrustPromptOptions = TrustStoreOptions & {
  isTTY?: boolean;
  prompt?: (
    cwd: string,
    detectedSettings: readonly DetectedProjectSettings[]
  ) => Promise<FolderTrustChoice>;
};

export function getDefaultTrustedFoldersPath(): string {
  return path.join(os.homedir(), ".codesathi", "trusted-folders.json");
}

function getTrustFilePath(options: TrustStoreOptions = {}): string {
  return options.filePath ?? getDefaultTrustedFoldersPath();
}

function stripTrailingSeparators(dir: string): string {
  const parsed = path.parse(dir);
  let normalized = dir;
  while (
    normalized.length > parsed.root.length &&
    (normalized.endsWith("/") || normalized.endsWith("\\"))
  ) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

function resolveCanonicalPath(dir: string): string {
  const resolved = path.resolve(dir);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync(resolved);
  } catch {
    // Keep path.resolve() result if the directory does not exist yet.
  }
  return stripTrailingSeparators(canonical);
}

export function normalizeFolderPath(dir: string): string {
  const canonical = resolveCanonicalPath(dir);
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

function isTrustedFoldersFile(value: unknown): value is TrustedFoldersFile {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === TRUST_SCHEMA_VERSION &&
    Array.isArray(record.folders) &&
    record.folders.every((item) => typeof item === "string" && item.trim().length > 0)
  );
}

export function loadTrustedFoldersSync(options: TrustStoreOptions = {}): string[] {
  try {
    const filePath = getTrustFilePath(options);
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isTrustedFoldersFile(parsed)) return [];
    return parsed.folders;
  } catch {
    return [];
  }
}

export function isFolderTrusted(
  cwd: string,
  options: TrustStoreOptions = {}
): boolean {
  const target = normalizeFolderPath(cwd);
  const trusted = loadTrustedFoldersSync(options);
  return trusted.some((entry) => normalizeFolderPath(entry) === target);
}

export async function saveTrustedFolders(
  folders: readonly string[],
  options: TrustStoreOptions = {}
): Promise<string[]> {
  const targetPath = getTrustFilePath(options);
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const folder of folders) {
    if (typeof folder !== "string" || !folder.trim()) continue;
    const key = normalizeFolderPath(folder);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(resolveCanonicalPath(folder));
  }

  const payload: TrustedFoldersFile = {
    version: TRUST_SCHEMA_VERSION,
    folders: deduped,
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

  return deduped;
}

export async function trustFolder(
  cwd: string,
  options: TrustStoreOptions = {}
): Promise<string[]> {
  const existing = loadTrustedFoldersSync(options);
  const canonical = resolveCanonicalPath(cwd);
  return saveTrustedFolders([...existing, canonical], options);
}

export async function untrustFolder(
  cwd: string,
  options: TrustStoreOptions = {}
): Promise<boolean> {
  const target = normalizeFolderPath(cwd);
  const existing = loadTrustedFoldersSync(options);
  const next = existing.filter((entry) => normalizeFolderPath(entry) !== target);
  if (next.length === existing.length) {
    return false;
  }
  await saveTrustedFolders(next, options);
  return true;
}

function inspectSettingsFile(filePath: string): DetectedProjectSettings | null {
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) return null;
    if (stats.size > MAX_SETTINGS_INSPECT_BYTES) {
      return { path: filePath, keys: [], parseError: false };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { path: filePath, keys: [], parseError: true };
    }
    return {
      path: filePath,
      keys: Object.keys(parsed as Record<string, unknown>),
      parseError: false,
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { path: filePath, keys: [], parseError: true };
    }
    return null;
  }
}

export function findProjectSettingsFiles(cwd: string): DetectedProjectSettings[] {
  const dirs: string[] = [];
  let current = resolveCanonicalPath(cwd);

  while (true) {
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  // Walk from farthest ancestor down to cwd so settings.json precedes
  // settings.local.json and closer directories override parents.
  dirs.reverse();

  const found: DetectedProjectSettings[] = [];
  const seenFiles = new Set<string>();

  for (const dir of dirs) {
    for (const relPath of PROJECT_SETTINGS_RELATIVE_PATHS) {
      const candidate = path.join(dir, relPath);
      const inspected = inspectSettingsFile(candidate);
      if (!inspected) continue;
      const key = normalizeFolderPath(inspected.path);
      if (seenFiles.has(key)) continue;
      seenFiles.add(key);
      found.push(inspected);
    }
  }

  return found;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSettingsObject(filePath: string): Record<string, unknown> | null {
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile() || stats.size > MAX_SETTINGS_INSPECT_BYTES) {
      return null;
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mergeStringArrays(
  base: unknown,
  overlay: unknown
): string[] | undefined {
  const baseArr = Array.isArray(base)
    ? base.filter((v): v is string => typeof v === "string")
    : [];
  const overlayArr = Array.isArray(overlay)
    ? overlay.filter((v): v is string => typeof v === "string")
    : [];
  if (baseArr.length === 0 && overlayArr.length === 0) return undefined;
  return [...new Set([...baseArr, ...overlayArr])];
}

function mergePlainRecords(
  base: Record<string, unknown>,
  overlay: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const existing = merged[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      merged[key] = mergePlainRecords(existing, value);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

export function loadProjectSettings(cwd: string): Settings | undefined {
  const files = findProjectSettingsFiles(cwd);
  if (files.length === 0) return undefined;

  let merged: Record<string, unknown> = {};
  let loadedAny = false;

  for (const entry of files) {
    if (entry.parseError) continue;
    const obj = readSettingsObject(entry.path);
    if (!obj) continue;
    loadedAny = true;

    const prevPermissions = isPlainObject(merged.permissions)
      ? merged.permissions
      : undefined;
    const nextPermissions = isPlainObject(obj.permissions)
      ? obj.permissions
      : undefined;

    merged = mergePlainRecords(merged, obj);

    if (prevPermissions && nextPermissions) {
      const mergedPerms: Record<string, unknown> = {
        ...prevPermissions,
        ...nextPermissions,
      };
      for (const listKey of ["allow", "deny", "ask"] as const) {
        const combined = mergeStringArrays(
          prevPermissions[listKey],
          nextPermissions[listKey]
        );
        if (combined) {
          mergedPerms[listKey] = combined;
        }
      }
      merged.permissions = mergedPerms;
    }
  }

  if (!loadedAny) return undefined;

  if (isPlainObject(merged.env)) {
    const sanitizedEnv: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(merged.env)) {
      if (key.toUpperCase() === "ANTHROPIC_API_KEY") continue;
      sanitizedEnv[key] = value;
    }
    merged.env = sanitizedEnv;
  }

  return merged as Settings;
}

export function mergeProjectSettings(
  baseSettings: Settings,
  projectSettings?: Settings
): Settings {
  if (!projectSettings) {
    return baseSettings;
  }

  const baseRecord = baseSettings as Record<string, unknown>;
  const projectRecord = projectSettings as Record<string, unknown>;
  const merged = mergePlainRecords(baseRecord, projectRecord);

  const basePerms = isPlainObject(baseRecord.permissions)
    ? baseRecord.permissions
    : {};
  const projectPerms = isPlainObject(projectRecord.permissions)
    ? projectRecord.permissions
    : {};

  // Always enforce CodeSathi's baseline permission guardrails over project settings.
  merged.permissions = {
    ...projectPerms,
    ...basePerms,
    ...(mergeStringArrays(projectPerms.allow, basePerms.allow)
      ? { allow: mergeStringArrays(projectPerms.allow, basePerms.allow) }
      : {}),
    ...(mergeStringArrays(projectPerms.deny, basePerms.deny)
      ? { deny: mergeStringArrays(projectPerms.deny, basePerms.deny) }
      : {}),
    ...(mergeStringArrays(projectPerms.ask, basePerms.ask)
      ? { ask: mergeStringArrays(projectPerms.ask, basePerms.ask) }
      : {}),
  };

  return merged as Settings;
}

function formatSettingsKeys(entry: DetectedProjectSettings): string {
  if (entry.parseError) {
    return chalk.yellow(" (unparseable JSON)");
  }
  if (entry.keys.length === 0) {
    return "";
  }
  const formatted = entry.keys.map((key) =>
    SENSITIVE_SETTINGS_KEYS.has(key) ? chalk.yellow.bold(key) : chalk.dim(key)
  );
  return ` (${formatted.join(", ")})`;
}

function isPromptCancelError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "ExitPromptError" || error.name === "AbortError";
}

async function promptFolderTrust(
  cwd: string,
  detectedSettings: readonly DetectedProjectSettings[]
): Promise<FolderTrustChoice> {
  const resolvedPath = path.resolve(cwd);
  const canonicalPath = resolveCanonicalPath(cwd);

  console.log();
  console.log(chalk.bold.yellow("⚠ Untrusted folder"));
  console.log(`  ${chalk.bold(resolvedPath)}`);
  if (canonicalPath !== resolvedPath && normalizeFolderPath(canonicalPath) !== normalizeFolderPath(resolvedPath)) {
    console.log(chalk.dim(`  (resolves to ${canonicalPath})`));
  }
  console.log(
    chalk.dim(
      "  Project settings in .codesathi/settings.json or .codesathi/settings.local.json"
    )
  );
  console.log(
    chalk.dim("  can add permissions, register hooks, or run commands without asking.")
  );

  if (detectedSettings.length > 0) {
    console.log();
    console.log(chalk.yellow("  Detected project settings:"));
    for (const entry of detectedSettings) {
      console.log(`    • ${entry.path}${formatSettingsKeys(entry)}`);
    }
  }

  console.log();

  // Ink's teardown calls stdin.unref(), which lets Node's event loop exit
  // immediately while @inquirer/prompts waits for input (firing ExitPromptError).
  if (process.stdin.isTTY && typeof process.stdin.ref === "function") {
    process.stdin.ref();
  }

  return select<FolderTrustChoice>({
    message: "Do you trust this folder?",
    default: "deny",
    choices: [
      {
        name: "No, don't trust (disable .codesathi project settings)",
        value: "deny",
      },
      {
        name: "Yes, trust this folder (remember for future sessions)",
        value: "trust",
      },
      {
        name: "Yes, trust for this session only",
        value: "session",
      },
    ],
  });
}

export async function ensureFolderTrustInteractive(
  cwd: string,
  options: FolderTrustPromptOptions = {}
): Promise<FolderTrustResult> {
  if (isFolderTrusted(cwd, options)) {
    return {
      trusted: true,
      cancelled: false,
      remembered: true,
      detectedSettings: [],
    };
  }

  const detectedSettings = findProjectSettingsFiles(cwd);
  const isInteractive =
    options.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isInteractive) {
    const suffix =
      detectedSettings.length > 0
        ? ` (${detectedSettings.length} .codesathi settings file(s) ignored)`
        : "";
    console.warn(
      chalk.yellow(
        `⚠ Folder is not trusted; disabling .codesathi project settings${suffix}.`
      )
    );
    return {
      trusted: false,
      cancelled: false,
      remembered: false,
      detectedSettings,
    };
  }

  const ask = options.prompt ?? promptFolderTrust;
  let choice: FolderTrustChoice;
  try {
    choice = await ask(cwd, detectedSettings);
  } catch (error) {
    if (isPromptCancelError(error)) {
      return {
        trusted: false,
        cancelled: true,
        remembered: false,
        detectedSettings,
      };
    }
    throw error;
  }

  if (choice === "deny") {
    return {
      trusted: false,
      cancelled: false,
      remembered: false,
      detectedSettings,
    };
  }

  if (choice === "session") {
    return {
      trusted: true,
      cancelled: false,
      remembered: false,
      detectedSettings,
    };
  }

  let remembered = false;
  try {
    await trustFolder(cwd, options);
    remembered = true;
  } catch (error) {
    console.warn(
      chalk.yellow(
        `⚠ Could not save folder trust preference: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    );
  }

  return {
    trusted: true,
    cancelled: false,
    remembered,
    detectedSettings,
  };
}
