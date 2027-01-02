import { Command } from "commander";
import { printBanner } from "./ui/banner.js";
import { ensureNodeVersion } from "./config/env.js";
import { promptForLogin, runLogout } from "./commands/auth.js";
import {
    ensureSetupInteractive,
    formatSetupSummary,
    getSetupStatus,
    runSetupCommand,
} from "./commands/setup.js";
import chalk from "chalk";
import { runQuery } from "./agent/run-query.js";
import { CliMode, parseCliMode } from "./agent/modes.js";
import { startChat } from "./commands/chat.js";
import { wakeUp } from "./commands/wake-up.js";

function parseMode(value: string): CliMode {
    const mode = parseCliMode(value);

    if (!mode) {
        throw new Error(`Invalid mode "${value}". Use agent, ask or plan.`);
    }

    return mode;
}

export function createCli() {

    const program = new Command()
        .name("CodeSathi")
        .version("1.0.0")
        .description("Learn the Claude Agent SDK through CLI")
        .action(async () => {
            const status = getSetupStatus();
            if (!status.complete && process.stdin.isTTY && process.stdout.isTTY) {
                await ensureSetupInteractive({ printHeader: true });
                console.log(
                    chalk.dim('Next: run "pnpm dev wakeup" or "pnpm dev chat" to start.')
                );
                return;
            }
            program.outputHelp();
        });

    program.command("setup")
        .description("Check setup status and configure username, API key, and theme")
        .option("-f, --force", "Re-run setup even if already configured", false)
        .action(async (opts: { force: boolean }) => {
            await runSetupCommand({ printHeader: true, force: opts.force });
        });

    program.command("banner")
        .description("Show the banner")
        .action(() => {
            printBanner();
        });

    program.command("login")
        .description("Log in with your username and save your API key securely")
        .action(async () => {
            await promptForLogin();
        });

    program.command("logout")
        .description("Log out and remove your saved API key from the OS keyring")
        .action(async () => {
            const result = await runLogout();
            if (result.deletedKey || result.clearedUsername) {
                console.log(
                    chalk.green("✔ ") +
                        `Logged out · removed saved credentials from ${result.storageLabel}`
                );
            } else {
                console.log(chalk.dim("No saved credentials found to remove."));
            }
            if (result.hadEnvKey) {
                console.log(
                    chalk.yellow(
                        "Note: ANTHROPIC_API_KEY is also set in your environment."
                    )
                );
            }
        });

    program.command("talk")
        .description("Send one shot prompt to the agent")
        .argument("<prompt>", "The prompt to send to the agent ")
        .action(async (prompt: string, opts: { verbose?: boolean }) => {
            const setup = await ensureSetupInteractive();
            await runQuery(prompt, { verbose: opts.verbose, apiKey: setup.apiKey });
        })

    program
        .command("wakeup")
        .description("Banner, preflight, mode picker, then chat")
        .action(async () => {
          await wakeUp();
        });

    program.command("chat")
        .description("Interactive streaming chat session")
        .option("-m --mode <mode> ", "agent | ask | plan", "agent")
        .option("-v, --verbose", "Show agent loop message types", false)
        .action(
            async ( opts: { mode: string, verbose: boolean }) => {
                const setup = await ensureSetupInteractive();
                await startChat({
                    mode: parseMode(opts.mode), 
                    verbose: opts.verbose,
                    username: setup.username,
                    apiKey: setup.apiKey,
                })
            }
        )

    program
        .command("doctor")
        .description("Check environment is ready")
        .action(async () => {
            const version = await ensureNodeVersion();
            const status = getSetupStatus();

            console.log(chalk.green(`✔ Node.js ${version} (>= 18)`));
            for (const line of formatSetupSummary(status)) {
                console.log(line);
            }

            if (!status.complete) {
                throw new Error(
                    `Setup is incomplete (missing: ${status.missing.join(", ")}). Run "pnpm dev setup" to finish setup.`
                );
            }
        })

    return program;
}
