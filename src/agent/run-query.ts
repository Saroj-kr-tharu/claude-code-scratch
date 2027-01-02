import { query } from "@anthropic-ai/claude-agent-sdk";
import chalk from "chalk";
import {
    formatAttachedMentionsNote,
    formatBlockedMentionsError,
    validateFileMentions,
} from "./file-mentions.js";
import { ensureFolderTrustInteractive } from "./folder-trust.js";
import { createMessageHandler } from "./message-handler.js";
import { buildModeOptions, CliMode } from "./modes.js";
import { getSandboxFallbackWarning } from "./sandbox.js";


export type RunQueryOptions = {
    mode?:CliMode,
    verbose?: boolean,
    apiKey?: string,
    trustedFolder?: boolean
}

export async function runQuery(prompt: string, options: RunQueryOptions={}) {
    try {
        const {verbose = false, mode= "agent", apiKey} = options;
        const cwd = process.cwd();
        const mentions = await validateFileMentions(prompt, cwd);
        if (mentions.blocked.length > 0) {
            console.error(chalk.red(formatBlockedMentionsError(mentions.blocked)));
            process.exitCode = 1;
            return;
        }
        if (mentions.attached.length > 0) {
            console.log(chalk.dim(formatAttachedMentionsNote(mentions.attached)));
        }
        let trustedFolder = options.trustedFolder;
        if (trustedFolder === undefined) {
            const trustResult = await ensureFolderTrustInteractive(cwd);
            if (trustResult.cancelled) {
                console.log(chalk.dim("Cancelled."));
                return;
            }
            trustedFolder = trustResult.trusted;
        }
        if (!trustedFolder) {
            console.log(chalk.dim("Folder is not trusted — .codesathi project settings are disabled."));
        }
        if (mode === "agent") {
            const sandboxWarning = getSandboxFallbackWarning();
            if (sandboxWarning) {
                console.warn(chalk.bold.yellow(`⚠ ${sandboxWarning}`));
            }
        }
        const onMessage = createMessageHandler({ verbose });
        for await (const message of query({
            prompt,
            options: buildModeOptions(mode, undefined, cwd, undefined, apiKey, trustedFolder)
        })) {
            onMessage(message);
        }

    } catch (error) {
        console.error(chalk.red("Error: "), error)
    }
}