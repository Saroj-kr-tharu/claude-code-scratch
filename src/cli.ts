import { Command } from "commander";

export function createCli() {

    const program = new Command()
    .name("claude-cli")
    .version("1.0.0")
    .description("Learn the Claude Agent SDK through CLI")
    

    program.command("hello")
    .description("Print a greeting")
    .action(() => {
        console.log("Hello World muji ");
    });

    program.command("bye")
    .description("Say goodbye to the world")
    .action(() => {
        console.log("Goodbye World");
    });

    return program;
 }