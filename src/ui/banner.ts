import chalk from "chalk";
import figlet from "figlet";
import boxen from "boxen";

export function printBanner() {

    const title = figlet.textSync("Claude CLI", {font: "Standard"} );
    const panel = boxen(
        chalk.cyan("Learn the Claude Agent SDK \n ") + 
        chalk.dim("Full Production Ready"), 
        {padding: 1, borderColor: "cyan"}
    );
    console.log(title);
    console.log(panel);
} 