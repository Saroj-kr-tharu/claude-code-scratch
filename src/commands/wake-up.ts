import chalk from "chalk";
import { ensureSetupInteractive } from "./setup.js";
import { startChat } from "./chat.js";
import { ensureNodeVersion, getEnvironmentChecks } from "../config/env.js";
import { printBanner } from "../ui/banner.js";
import { fmt } from "../ui/format.js";
import { runWakeUpInk } from "../ui/ink/wakeup-screen.js";

export async function wakeUp(): Promise<void> {
  let setup;
  let checks;
  try {
    await ensureNodeVersion();
    setup = await ensureSetupInteractive({ printHeader: true });
    checks = await getEnvironmentChecks({
      resolved: {
        apiKey: setup.apiKey,
        source: setup.apiKeySource,
        username: setup.username,
        storageLabel: setup.storageLabel,
      },
    });
  } catch (error) {
    printBanner(null);
    console.log();
    console.error(fmt.error(error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }

  const mode = await runWakeUpInk(checks, setup.username);
  if (!mode) {
    console.log(fmt.dim("Cancelled."));
    return;
  }

  // Alternate screen restores the primary buffer on exit, so print the
  // settled summary once before handing off to chat.
  printBanner(setup.username);
  console.log();
  for (const check of checks) {
    console.log(chalk.green(`✓ ${check.label}`));
  }
  const modeColor =
    mode === "agent" ? chalk.green.bold : mode === "ask" ? chalk.blue.bold : chalk.yellow.bold;
  console.log(`\n${chalk.green("✔")} ${chalk.bold("Selected mode:")} ${modeColor(mode)}\n`);

  await startChat({ mode, username: setup.username, apiKey: setup.apiKey });
}
