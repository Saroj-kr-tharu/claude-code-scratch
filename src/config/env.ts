import chalk from "chalk";
import "dotenv/config";
import { execa } from "execa";

export function requireApiKey(): string {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error(
      "Missing ANTHROPIC_API_KEY. Copy .env.example to .env and add your key."
    );
  }
  return key;
}


export type EnvCheck = {
  ok: boolean;
  label: string;
  detail?: string;
};

export async function getEnvironmentChecks(): Promise<EnvCheck[]> {
  const { stdout } = await execa("node", ["-v"]);
  const version = stdout.trim();
  const major = parseInt(version.replace(/^v/, "").split(".")[0] ?? "0", 10);

  if (major < 18) {
    throw new Error(`Node.js 18+ required (found ${version})`);
  }

  requireApiKey();
  return [
    { ok: true, label: "Node.js", detail: `${version}  (>= 18 required)` },
    { ok: true, label: "ANTHROPIC_API_KEY", detail: "detected in environment" },
  ];
}

export async function checkEnvironment(): Promise<void> {
  const checks = await getEnvironmentChecks();
  for (const check of checks) {
    const suffix = check.detail ? `  ${chalk.dim(check.detail)}` : "";
    console.log(`${chalk.green(`✓ ${check.label}`)}${suffix}`);
  }
}