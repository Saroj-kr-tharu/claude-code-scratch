import { input, password } from "@inquirer/prompts";
import chalk from "chalk";
import {
  clearCredentials,
  getKeyringLabel,
  readUsernameSync,
  resolveApiKey,
  saveCredentials,
  validateApiKey,
  validateUsername,
  type CredentialOptions,
  type ResolvedApiKey,
} from "../config/credentials.js";
import { requireApiKey } from "../config/env.js";
import { printBanner } from "../ui/banner.js";

export type LoginOptions = CredentialOptions & {
  reason?: string;
  currentUsername?: string | null;
};

export type LoginResult = {
  username: string;
  apiKey: string;
  storageLabel: string;
};

export async function promptForLogin(
  options: LoginOptions = {}
): Promise<LoginResult> {
  const storageLabel = getKeyringLabel();
  const existingUsername =
    options.currentUsername !== undefined
      ? options.currentUsername
      : readUsernameSync(options);

  console.log();
  console.log(chalk.cyan.bold("✳ CodeSathi Login"));
  if (options.reason) {
    console.log(chalk.dim(options.reason));
  }
  console.log(
    chalk.dim(
      `Your API key will be stored securely in ${storageLabel} (no .env file needed).`
    )
  );
  console.log();

  const username = await input({
    message: "Username:",
    default: existingUsername ?? undefined,
    validate: validateUsername,
  });

  const apiKey = await password({
    message: "Anthropic API key:",
    mask: "*",
    validate: validateApiKey,
  });

  const saved = await saveCredentials(username, apiKey, options);
  console.log();
  console.log(
    chalk.green("✔ ") +
      `Logged in as ${chalk.bold(saved.username)} · API key saved in ${saved.storageLabel}`
  );
  console.log();

  return saved;
}

export async function ensureApiKeyInteractive(
  options: CredentialOptions & { printHeader?: boolean } = {}
): Promise<ResolvedApiKey> {
  const existing = resolveApiKey(options);
  if (existing) {
    return existing;
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    requireApiKey(options);
  }

  if (options.printHeader) {
    printBanner(null);
  }

  const saved = await promptForLogin({
    ...options,
    reason: "First-run setup — enter your username and Anthropic API key.",
  });

  return {
    apiKey: saved.apiKey,
    source: "keyring",
    username: saved.username,
    storageLabel: saved.storageLabel,
  };
}

export async function runLogout(
  options: CredentialOptions = {}
): Promise<{
  deletedKey: boolean;
  clearedUsername: boolean;
  hadEnvKey: boolean;
  storageLabel: string;
}> {
  const storageLabel = getKeyringLabel();
  const result = await clearCredentials(options);
  return { ...result, storageLabel };
}
