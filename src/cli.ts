import { Command } from "commander";
import { printBanner } from "./ui/banner.js";
import { ensureNodeVersion } from "./config/env.js";
import { getKeyringLabel, resolveApiKey } from "./config/credentials.js";
import { ensureApiKeyInteractive, promptForLogin, runLogout } from "./commands/auth.js";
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
            const resolved = await ensureApiKeyInteractive();
            await runQuery(prompt, { verbose: opts.verbose, apiKey: resolved.apiKey });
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
                const resolved = await ensureApiKeyInteractive();
                await startChat({
                    mode: parseMode(opts.mode), 
                    verbose: opts.verbose,
                    username: resolved.username,
                    apiKey: resolved.apiKey,
                })
            }
        )

    program
        .command("doctor")
        .description("Check environment is ready")
        .action(async () => {
            const version = await ensureNodeVersion();
            const resolved = resolveApiKey();
            if (!resolved) {
                throw new Error(
                    `ANTHROPIC_API_KEY is not set. Run "pnpm dev login" to save it securely in ${getKeyringLabel()}.`
                );
            }

            console.log(chalk.green(`✔ Node.js ${version} (>= 18)`));
            console.log(
                chalk.green(
                    `✔ Anthropic API Key is set (${
                        resolved.source === "keyring"
                            ? `saved in ${resolved.storageLabel}`
                            : "environment"
                    })`
                )
            );
            if (resolved.username) {
                console.log(chalk.green(`✔ Logged in as ${resolved.username}`));
            }
        })

    return program;
}
