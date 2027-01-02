import chalk from "chalk";
import { execa } from "execa";
import {
  getKeyringLabel,
  resolveApiKey,
  stripApiKeyFromEnv,
  type CredentialOptions,
  type ResolvedApiKey,
} from "./credentials.js";
import { THEME_LABELS, getThemeName } from "../ui/theme.js";

export function requireApiKey(options?: CredentialOptions): string {
  const resolved = resolveApiKey(options);
  if (!resolved) {
    throw new Error(
      `Missing ANTHROPIC_API_KEY. Run "pnpm dev setup" (or "pnpm dev wakeup") to set up your username, API key, and theme securely in ${getKeyringLabel()}.`
    );
  }
  return resolved.apiKey;
}

export async function ensureNodeVersion(): Promise<string> {
  const { stdout } = await execa("node", ["-v"], {
    env: stripApiKeyFromEnv(),
    extendEnv: false,
  });
  const version = stdout.trim();
  const major = parseInt(version.replace(/^v/, "").split(".")[0] ?? "0", 10);

  if (major < 18) {
    throw new Error(`Node.js 18+ required (found ${version})`);
  }

  return version;
}

export type EnvCheck = {
  ok: boolean;
  label: string;
  detail?: string;
};

export async function getEnvironmentChecks(
  options?: CredentialOptions & { resolved?: ResolvedApiKey }
): Promise<EnvCheck[]> {
  const version = await ensureNodeVersion();
  const resolved = options?.resolved ?? resolveApiKey(options);

  if (!resolved) {
    requireApiKey(options);
  }

  const keyDetail =
    resolved?.source === "keyring"
      ? `saved in ${resolved.storageLabel}`
      : "detected in environment";

  const checks: EnvCheck[] = [
    { ok: true, label: "Node.js", detail: `${version}  (>= 18 required)` },
    { ok: true, label: "ANTHROPIC_API_KEY", detail: keyDetail },
  ];

  if (resolved?.username) {
    checks.push({ ok: true, label: "Account", detail: resolved.username });
  }

  checks.push({ ok: true, label: "Theme", detail: THEME_LABELS[getThemeName()] });

  return checks;
}

export async function checkEnvironment(): Promise<void> {
  const checks = await getEnvironmentChecks();
  for (const check of checks) {
    const suffix = check.detail ? `  ${chalk.dim(check.detail)}` : "";
    console.log(`${chalk.green(`✓ ${check.label}`)}${suffix}`);
  }
}
