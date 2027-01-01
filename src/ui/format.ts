import chalk from "chalk";

export const fmt = {
    system: (text: string) => chalk.gray(text),
    assistant: (text: string) => chalk.cyan(text),
    tool: (text: string) => chalk.yellow(text),
    toolResult: (text: string) => chalk.dim.green(text),
    sucess: (text: string) => chalk.green(text),
    error: (text: string) => chalk.red(text),
    dim: (text: string) => chalk.dim(text),
    label: (text: string) => chalk.bold.white(text),
    mode: (text: string) => chalk.magenta(text),
}

export function truncate(text: string, max=200): string { 
    if(text.length <=max) return text; 

    return `${text.slice(0, max)}...`
}

export function truncateLines(text: string, maxLines = 12, maxChars = 600): string {
    const normalized = text.replace(/\r\n/g, "\n").trimEnd();
    if (!normalized) return "";

    const lines = normalized.split("\n");
    let clipped = false;
    let outputLines = lines;

    if (lines.length > maxLines) {
        outputLines = lines.slice(0, maxLines);
        clipped = true;
    }

    let result = outputLines.join("\n");
    if (result.length > maxChars) {
        result = result.slice(0, maxChars).trimEnd();
        clipped = true;
    }

    if (!clipped) return result;

    const shownLines = result.split("\n").length;
    const remainingLines = lines.length - shownLines;
    if (remainingLines > 0) {
        return `${result}\n… (+${remainingLines} more line${remainingLines === 1 ? "" : "s"})`;
    }
    return `${result}…`;
}