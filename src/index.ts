import { createCli } from "./cli.js";
import { initThemeFromDisk } from "./ui/theme.js";

initThemeFromDisk();
createCli().parse(process.argv);