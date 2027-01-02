import { confirm, input, password } from "@inquirer/prompts";
import chalk from "chalk";
import path from "node:path";
import {
  getKeyringLabel,
  maskApiKey,
  readUsernameSync,
  resolveApiKey,
  saveCredentials,
  saveUsername,
  validateApiKey,
  validateUsername,
  type ApiKeySource,
  type CredentialOptions,
  type ResolvedApiKey,
} from "../config/credentials.js";
import { printBanner } from "../ui/banner.js";
import { runSetupThemePickerInk } from "../ui/ink/setup-theme-picker.js";
import {
  THEME_LABELS,
  THEMES,
  getThemeConfigPath,
  getThemeName,
  readSavedThemeSync,
  saveTheme,
  setTheme,
  type ThemeName,
} from "../ui/theme.js";

export type SetupField = "username" | "apiKey" | "theme";

export type SetupOptions = CredentialOptions & {
  themeFilePath?: string;
  printHeader?: boolean;
  reason?: string;
  force?: boolean;
  resolvedApiKey?: ResolvedApiKey | null;
};

export type SetupStatus = {
  complete: boolean;
  hasUsername: boolean;
  hasApiKey: boolean;
  hasTheme: boolean;
  username: string | null;
  apiKey: ResolvedApiKey | null;
  theme: ThemeName | null;
  missing: SetupField[];
};

export type SetupResult = {
  username: string;
  apiKey: string;
  apiKeySource: ApiKeySource;
  theme: ThemeName;
  storageLabel: string;
};

const FIELD_LABELS: Record<SetupField, string> = {
  username: "username",
  apiKey: "API key",
  theme: "theme",
};

function resolveThemeFilePath(options: SetupOptions = {}): string {
  if (options.themeFilePath) return options.themeFilePath;
  if (options.configDir) return path.join(options.configDir, "theme.json");
  return getThemeConfigPath();
}

function colorize(color: string, text: string): string {
  if (color.startsWith("#")) {
    return chalk.hex(color)(text);
  }
  switch (color) {
    case "cyan":
      return chalk.cyan(text);
    case "white":
      return chalk.white(text);
    case "gray":
      return chalk.gray(text);
    case "green":
      return chalk.green(text);
    case "yellow":
      return chalk.yellow(text);
    case "red":
      return chalk.red(text);
    case "blue":
      return chalk.blue(text);
    case "magenta":
      return chalk.magenta(text);
    default:
      return text;
  }
}

function renderThemeSwatch(name: ThemeName): string {
  const palette = THEMES[name];
  return [
    colorize(palette.accent, "●"),
    colorize(palette.success, "●"),
    colorize(palette.warning, "●"),
    colorize(palette.error, "●"),
  ].join("");
}

function formatMissingFields(missing: readonly SetupField[]): string {
  return missing.map((field) => FIELD_LABELS[field]).join(", ");
}

export function getSetupStatus(options: SetupOptions = {}): SetupStatus {
  const apiKey =
    options.resolvedApiKey !== undefined
      ? options.resolvedApiKey
      : resolveApiKey(options);
  const username = apiKey?.username?.trim() || readUsernameSync(options);
  const theme = readSavedThemeSync(resolveThemeFilePath(options));

  const hasUsername = Boolean(username);
  const hasApiKey = Boolean(apiKey);
  const hasTheme = theme !== null;

  const missing: SetupField[] = [];
  if (!hasUsername) missing.push("username");
  if (!hasApiKey) missing.push("apiKey");
  if (!hasTheme) missing.push("theme");

  return {
    complete: missing.length === 0,
    hasUsername,
    hasApiKey,
    hasTheme,
    username,
    apiKey,
    theme,
    missing,
  };
}

export function formatPlainSetupSummary(status: SetupStatus): string[] {
  const lines: string[] = [];

  lines.push(
    status.hasUsername
      ? `✔ Username: ${status.username ?? ""}`
      : "✗ Username: not set"
  );

  if (status.hasApiKey && status.apiKey) {
    const sourceText =
      status.apiKey.source === "keyring"
        ? `saved in ${status.apiKey.storageLabel}`
        : "environment";
    lines.push(`✔ API key: ${maskApiKey(status.apiKey.apiKey)} (${sourceText})`);
  } else {
    lines.push("✗ API key: not set");
  }

  lines.push(
    status.hasTheme && status.theme
      ? `✔ Theme: ${THEME_LABELS[status.theme]}`
      : "✗ Theme: not set"
  );

  return lines;
}

export function formatSetupSummary(status: SetupStatus): string[] {
  const lines: string[] = [];

  lines.push(
    status.hasUsername
      ? `${chalk.green("✔")} Username: ${chalk.bold(status.username ?? "")}`
      : `${chalk.red("✗")} Username: ${chalk.dim("not set")}`
  );

  if (status.hasApiKey && status.apiKey) {
    const sourceText =
      status.apiKey.source === "keyring"
        ? `saved in ${status.apiKey.storageLabel}`
        : "environment";
    lines.push(
      `${chalk.green("✔")} API key: ${chalk.dim(`${maskApiKey(status.apiKey.apiKey)} (${sourceText})`)}`
    );
  } else {
    lines.push(`${chalk.red("✗")} API key: ${chalk.dim("not set")}`);
  }

  lines.push(
    status.hasTheme && status.theme
      ? `${chalk.green("✔")} Theme: ${renderThemeSwatch(status.theme)} ${chalk.bold(THEME_LABELS[status.theme])}`
      : `${chalk.red("✗")} Theme: ${chalk.dim("not set")}`
  );

  return lines;
}

export async function runSetupWizard(
  options: SetupOptions = {}
): Promise<SetupResult> {
  const status = getSetupStatus(options);
  const storageLabel = getKeyringLabel();
  const themeFilePath = resolveThemeFilePath(options);

  if (options.printHeader) {
    printBanner(status.username);
  }

  console.log();
  console.log(chalk.cyan.bold("✳ CodeSathi Setup"));
  if (options.reason) {
    console.log(chalk.dim(options.reason));
  }
  console.log(
    chalk.dim(
      `Your API key is stored securely in ${storageLabel} (no .env file needed).`
    )
  );
  console.log();

  const username = await input({
    message: "Username:",
    default: status.username ?? undefined,
    validate: validateUsername,
  });

  const existingKey = status.apiKey;
  const apiKeyInput = await password({
    message: existingKey
      ? `Anthropic API key (leave blank to keep ${maskApiKey(existingKey.apiKey)}):`
      : "Anthropic API key:",
    mask: "*",
    validate: (value) => {
      if (existingKey && value.trim() === "") {
        return true;
      }
      return validateApiKey(value);
    },
  });

  const enteredKey = apiKeyInput.trim();
  const previewApiKey = enteredKey || existingKey?.apiKey || "";
  if (!previewApiKey) {
    throw new Error("Anthropic API key is required to complete setup.");
  }
  const previewSourceLabel = enteredKey
    ? `will save in ${storageLabel}`
    : existingKey?.source === "keyring"
      ? `saved in ${existingKey.storageLabel}`
      : "environment";

  const selectedTheme = await runSetupThemePickerInk({
    username: username.trim(),
    maskedApiKey: maskApiKey(previewApiKey),
    apiKeySourceLabel: previewSourceLabel,
    initialTheme: status.theme ?? getThemeName(),
  });
  if (!selectedTheme) {
    throw new Error("Setup cancelled.");
  }

  let finalUsername: string;
  let finalApiKey: string;
  let finalApiKeySource: ApiKeySource;
  let finalStorageLabel: string;

  if (enteredKey) {
    const saved = await saveCredentials(username, enteredKey, options);
    finalUsername = saved.username;
    finalApiKey = saved.apiKey;
    finalApiKeySource = "keyring";
    finalStorageLabel = saved.storageLabel;
  } else if (existingKey) {
    finalUsername = await saveUsername(username, options);
    finalApiKey = existingKey.apiKey;
    finalApiKeySource = existingKey.source;
    finalStorageLabel = existingKey.storageLabel;
  } else {
    throw new Error("Anthropic API key is required to complete setup.");
  }

  await saveTheme(selectedTheme, themeFilePath);
  setTheme(selectedTheme);

  console.log();
  console.log(chalk.green.bold("✔ Setup complete!"));
  console.log(`  ${chalk.dim("Username:")} ${chalk.bold(finalUsername)}`);
  console.log(
    `  ${chalk.dim("API key:")}  ${maskApiKey(finalApiKey)} ${chalk.dim(
      `(${finalApiKeySource === "keyring" ? `saved in ${finalStorageLabel}` : "environment"})`
    )}`
  );
  console.log(
    `  ${chalk.dim("Theme:")}    ${renderThemeSwatch(selectedTheme)} ${chalk.bold(THEME_LABELS[selectedTheme])}`
  );
  console.log();

  return {
    username: finalUsername,
    apiKey: finalApiKey,
    apiKeySource: finalApiKeySource,
    theme: selectedTheme,
    storageLabel: finalStorageLabel,
  };
}

export async function ensureSetupInteractive(
  options: SetupOptions = {}
): Promise<SetupResult> {
  const status = getSetupStatus(options);
  if (status.complete && status.username && status.apiKey && status.theme) {
    return {
      username: status.username,
      apiKey: status.apiKey.apiKey,
      apiKeySource: status.apiKey.source,
      theme: status.theme,
      storageLabel: status.apiKey.storageLabel,
    };
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      `Setup is incomplete (missing: ${formatMissingFields(status.missing)}). Run "pnpm dev setup" in an interactive terminal.`
    );
  }

  const isFreshInstall = status.missing.length === 3;
  const reason =
    options.reason ??
    (isFreshInstall
      ? "First-run setup — configure your username, API key, and theme."
      : `Setup incomplete — please configure: ${formatMissingFields(status.missing)}.`);

  return runSetupWizard({
    ...options,
    reason,
  });
}

export async function runSetupCommand(
  options: SetupOptions = {}
): Promise<SetupResult | null> {
  const status = getSetupStatus(options);

  if (status.complete && !options.force) {
    console.log();
    console.log(chalk.green.bold("✔ CodeSathi is already set up."));
    console.log();
    for (const line of formatSetupSummary(status)) {
      console.log(`  ${line}`);
    }
    console.log();

    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      return null;
    }

    const shouldRerun = await confirm({
      message: "Re-run setup to update your username, API key, or theme?",
      default: false,
    });

    if (!shouldRerun) {
      console.log(chalk.dim("Keeping your existing setup."));
      return null;
    }

    return runSetupWizard({
      ...options,
      reason: "Update your username, API key, or theme.",
    });
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      `Setup is incomplete (missing: ${formatMissingFields(status.missing)}). Run "pnpm dev setup" in an interactive terminal.`
    );
  }

  const reason =
    status.missing.length === 3
      ? "First-run setup — configure your username, API key, and theme."
      : status.complete
        ? "Update your username, API key, or theme."
        : `Setup incomplete — please configure: ${formatMissingFields(status.missing)}.`;

  return runSetupWizard({
    ...options,
    reason,
  });
}
