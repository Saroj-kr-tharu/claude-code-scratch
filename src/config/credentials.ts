import { Entry } from "@napi-rs/keyring";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const KEYRING_SERVICE = "codesathi";
export const KEYRING_ACCOUNT = "anthropic-api-key";
const CONFIG_SCHEMA_VERSION = 1;
const MAX_USERNAME_LENGTH = 40;
const MIN_API_KEY_LENGTH = 10;

export type ApiKeySource = "env" | "keyring";

export type CredentialOptions = {
  configDir?: string;
};

export type UserConfig = {
  version: typeof CONFIG_SCHEMA_VERSION;
  username: string;
};

export type ResolvedApiKey = {
  apiKey: string;
  source: ApiKeySource;
  username: string | null;
  storageLabel: string;
};

let cachedCredential: { apiKey: string; source: ApiKeySource } | null = null;
let hadParentEnvKey = false;

export function stripApiKeyFromEnv(
  source: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.toUpperCase() === "ANTHROPIC_API_KEY") continue;
    sanitized[key] = value;
  }
  return sanitized;
}

function captureEnvApiKey(): string | null {
  const envKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!envKey) return null;
  hadParentEnvKey = true;
  cachedCredential = { apiKey: envKey, source: "env" };
  delete process.env.ANTHROPIC_API_KEY;
  return envKey;
}

export function getActiveApiKey(): string | null {
  return captureEnvApiKey() ?? cachedCredential?.apiKey ?? null;
}

export function getKeyringLabel(platform: NodeJS.Platform = process.platform): string {
  switch (platform) {
    case "darwin":
      return "macOS Keychain";
    case "win32":
      return "Windows Credential Manager";
    case "linux":
      return "Linux Secret Service";
    default:
      return "OS keyring";
  }
}

export function getConfigDir(): string {
  return path.join(os.homedir(), ".codesathi");
}

export function getConfigFilePath(options: CredentialOptions = {}): string {
  return path.join(options.configDir ?? getConfigDir(), "config.json");
}

function createKeyringEntry(): Entry {
  return new Entry(KEYRING_SERVICE, KEYRING_ACCOUNT);
}

function isUserConfig(value: unknown): value is UserConfig {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === CONFIG_SCHEMA_VERSION &&
    typeof record.username === "string" &&
    record.username.trim().length > 0
  );
}

export function validateUsername(value: string): string | true {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Please enter a username.";
  }
  if (trimmed.length > MAX_USERNAME_LENGTH) {
    return `Username must be ${MAX_USERNAME_LENGTH} characters or fewer.`;
  }
  if (/[\r\n\t]/.test(trimmed)) {
    return "Username cannot contain line breaks or tabs.";
  }
  return true;
}

export function validateApiKey(value: string): string | true {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Please enter your Anthropic API key.";
  }
  if (/\s/.test(trimmed)) {
    return "API key cannot contain spaces or line breaks.";
  }
  if (trimmed.length < MIN_API_KEY_LENGTH) {
    return "API key looks too short.";
  }
  return true;
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) return "••••";
  const prefix = trimmed.startsWith("sk-ant-")
    ? "sk-ant-"
    : trimmed.startsWith("sk-")
      ? "sk-"
      : "";
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function readUsernameSync(options: CredentialOptions = {}): string | null {
  try {
    const filePath = getConfigFilePath(options);
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isUserConfig(parsed) ? parsed.username.trim() : null;
  } catch {
    return null;
  }
}

export async function saveUsername(
  username: string,
  options: CredentialOptions = {}
): Promise<string> {
  const check = validateUsername(username);
  if (check !== true) {
    throw new Error(check);
  }
  const normalized = username.trim();
  const configDir = options.configDir ?? getConfigDir();
  const targetPath = getConfigFilePath(options);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;

  await fsp.mkdir(configDir, { recursive: true, mode: 0o700 });
  const payload: UserConfig = {
    version: CONFIG_SCHEMA_VERSION,
    username: normalized,
  };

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

export async function clearUsername(options: CredentialOptions = {}): Promise<boolean> {
  const targetPath = getConfigFilePath(options);
  try {
    await fsp.unlink(targetPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export function getSavedApiKey(): string | null {
  const entry = createKeyringEntry();
  const password = entry.getPassword();
  const trimmed = password?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function saveApiKey(apiKey: string): string {
  const check = validateApiKey(apiKey);
  if (check !== true) {
    throw new Error(check);
  }
  const normalized = apiKey.trim();
  const entry = createKeyringEntry();
  entry.setPassword(normalized);
  return normalized;
}

export function deleteApiKey(): boolean {
  const entry = createKeyringEntry();
  return entry.deleteCredential();
}

export async function saveCredentials(
  username: string,
  apiKey: string,
  options: CredentialOptions = {}
): Promise<{ username: string; apiKey: string; storageLabel: string }> {
  const userCheck = validateUsername(username);
  if (userCheck !== true) {
    throw new Error(userCheck);
  }
  const keyCheck = validateApiKey(apiKey);
  if (keyCheck !== true) {
    throw new Error(keyCheck);
  }

  // Save the API key to the OS keyring first so a keyring error never leaves
  // a half-saved username behind in config.json.
  const normalizedKey = saveApiKey(apiKey);
  const normalizedUser = await saveUsername(username, options);

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    hadParentEnvKey = true;
  }
  delete process.env.ANTHROPIC_API_KEY;
  cachedCredential = { apiKey: normalizedKey, source: "keyring" };

  return {
    username: normalizedUser,
    apiKey: normalizedKey,
    storageLabel: getKeyringLabel(),
  };
}

export async function clearCredentials(
  options: CredentialOptions = {}
): Promise<{ deletedKey: boolean; clearedUsername: boolean; hadEnvKey: boolean }> {
  const hadEnvKey =
    hadParentEnvKey || Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  let deletedKey = false;
  try {
    deletedKey = deleteApiKey();
  } catch (error) {
    throw new Error(
      `Failed to remove API key from ${getKeyringLabel()}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const clearedUsername = await clearUsername(options);

  delete process.env.ANTHROPIC_API_KEY;
  cachedCredential = null;

  return { deletedKey, clearedUsername, hadEnvKey };
}

export function resolveApiKey(options: CredentialOptions = {}): ResolvedApiKey | null {
  const username = readUsernameSync(options);
  const envKey = captureEnvApiKey();

  if (envKey) {
    return {
      apiKey: envKey,
      source: "env",
      username,
      storageLabel: "environment",
    };
  }

  if (cachedCredential) {
    return {
      apiKey: cachedCredential.apiKey,
      source: cachedCredential.source,
      username,
      storageLabel:
        cachedCredential.source === "keyring"
          ? getKeyringLabel()
          : "environment",
    };
  }

  let savedKey: string | null = null;
  try {
    savedKey = getSavedApiKey();
  } catch {
    return null;
  }

  if (!savedKey) {
    return null;
  }

  cachedCredential = { apiKey: savedKey, source: "keyring" };

  return {
    apiKey: savedKey,
    source: "keyring",
    username,
    storageLabel: getKeyringLabel(),
  };
}
