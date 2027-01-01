import chalk from "chalk";
import { readUsernameSync } from "../config/credentials.js";

export const SCENE_WIDTH = 80;
export const WIDE_SCENE_WIDTH = 96;
export const XL_SCENE_WIDTH = 106;
export const SCENE_HEIGHT = 19;

const THEME = {
    border: chalk.hex("#2DD4BF"),
    code: chalk.hex("#E6EDF3"),
    sathi: chalk.hex("#2DD4BF"),
    owl: chalk.hex("#F2C94C"),
    divider: chalk.hex("#475569"),
    tagWhite: chalk.bold.hex("#F8FAFC"),
    tagSathi: chalk.bold.hex("#2DD4BF"),
    subtitle: chalk.hex("#94A3B8"),
    featureTitle: chalk.bold.hex("#F8FAFC"),
    featureDesc: chalk.hex("#94A3B8"),
    motto: chalk.hex("#94A3B8"),
    ask: chalk.hex("#3B82F6"),
    plan: chalk.hex("#C084FC"),
    agent: chalk.hex("#4ADE80"),
    commands: chalk.hex("#FB7185"),
};

const GLYPHS: Record<string, string[]> = {
    C: [
        " _____ ",
        "/  ___|",
        "| |    ",
        "| |    ",
        "| |___ ",
        "\\_____|",
    ],
    o: [
        "       ",
        " _____ ",
        "/  _  \\",
        "| | | |",
        "| |_| |",
        "\\_____/",
    ],
    d: [
        "     _ ",
        " ___| |",
        "/  _  |",
        "| | | |",
        "| |_| |",
        "\\_____|",
    ],
    e: [
        "       ",
        " _____ ",
        "/  _  \\",
        "|  ___/",
        "| |___ ",
        "\\_____|",
    ],
    S: [
        " _____ ",
        "/  ___|",
        "| |___ ",
        "\\___  \\",
        " ___| |",
        "|_____/",
    ],
    a: [
        "       ",
        " _____ ",
        "|___  \\",
        " / _  |",
        "| |_| |",
        "\\_____|",
    ],
    t: [
        "  __  ",
        "_|  |_",
        "|_  _|",
        " |  | ",
        " |  |_",
        " \\___|",
    ],
    h: [
        " _     ",
        "| |    ",
        "| |__  ",
        "|  _ \\ ",
        "| | | |",
        "|_| |_|",
    ],
    i: [
        " _ ",
        "|_|",
        " _ ",
        "| |",
        "| |",
        "|_|",
    ],
};

const OWL_LINES = [
    "          ",
    "  '───'   ",
    "  (o,o)   ",
    "  /)_)  >_",
    '___"_"___ ',
    "          ",
];

type FeatureItem = {
    icon: string;
    color: (s: string) => string;
    title: string;
    desc: string;
};

function frameLine(content: string, visibleLength: number, innerWidth: number): string {
    const padRight = Math.max(0, innerWidth - visibleLength);
    return THEME.border("│") + content + " ".repeat(padRight) + THEME.border("│");
}

function centerLine(
    colored: string,
    visibleLength: number,
    innerWidth: number
): string {
    const left = Math.max(0, Math.floor((innerWidth - visibleLength) / 2));
    return frameLine(" ".repeat(left) + colored, left + visibleLength, innerWidth);
}

export function buildBannerLines(cols?: number, username?: string | null): string[] {
    const termCols = cols ?? process.stdout.columns ?? XL_SCENE_WIDTH;
    const xl = termCols >= XL_SCENE_WIDTH;
    const spacious = termCols >= WIDE_SCENE_WIDTH;
    const inner = xl ? 104 : spacious ? 94 : 78;
    const letterGap = spacious ? " " : "";
    const heroGap = xl ? "     " : spacious ? "    " : "   ";

    const resolvedUser = username !== undefined ? username : readUsernameSync();
    const trimmedUser = resolvedUser?.trim() || "";
    const maxUserDisplay = Math.max(8, inner - 14);
    const displayUser =
        trimmedUser.length > maxUserDisplay
            ? `${trimmedUser.slice(0, maxUserDisplay - 1)}…`
            : trimmedUser;

    const lines: string[] = [];
    lines.push(THEME.border("╭" + "─".repeat(inner) + "╮"));
    if (displayUser) {
        const rightMargin = 2;
        const userPlain = `Welcome, ${displayUser}`;
        const userColored = THEME.subtitle("Welcome, ") + THEME.tagSathi(displayUser);
        const leftPad = Math.max(0, inner - rightMargin - userPlain.length);
        lines.push(
            frameLine(
                " ".repeat(leftPad) + userColored,
                leftPad + userPlain.length,
                inner
            )
        );
    } else {
        lines.push(frameLine("", 0, inner));
    }

    // Hero row: hollow CodeSathi wordmark + golden owl mascot
    const codeRows = [0, 1, 2, 3, 4, 5].map((r) =>
        [..."Code"].map((ch) => GLYPHS[ch][r]).join(letterGap)
    );
    const sathiRows = [0, 1, 2, 3, 4, 5].map((r) =>
        [..."Sathi"].map((ch) => GLYPHS[ch][r]).join(letterGap)
    );
    const heroRawWidth =
        codeRows[0].length +
        letterGap.length +
        sathiRows[0].length +
        heroGap.length +
        OWL_LINES[0].length;

    for (let r = 0; r < 6; r++) {
        const coloredHero =
            THEME.code(codeRows[r]) +
            letterGap +
            THEME.sathi(sathiRows[r]) +
            heroGap +
            THEME.owl(OWL_LINES[r]);
        lines.push(centerLine(coloredHero, heroRawWidth, inner));
    }

    lines.push(frameLine("", 0, inner));

    // Divider row: ────────   Your sathi for every bug.   ────────
    const mainTagPlain = "Your sathi for every bug.";
    const mainTagColored =
        THEME.tagWhite("Your ") +
        THEME.tagSathi("sathi") +
        THEME.tagWhite(" for every bug.");
    const sideMargin = spacious ? 3 : 2;
    const tagGap = 3;
    const availForBars = inner - sideMargin * 2 - mainTagPlain.length - tagGap * 2;
    const leftBarLen = Math.max(2, Math.floor(availForBars / 2));
    const rightBarLen = Math.max(2, availForBars - leftBarLen);
    const dividerRow =
        " ".repeat(sideMargin) +
        THEME.divider("─".repeat(leftBarLen)) +
        " ".repeat(tagGap) +
        mainTagColored +
        " ".repeat(tagGap) +
        THEME.divider("─".repeat(rightBarLen));
    lines.push(
        frameLine(
            dividerRow,
            sideMargin + leftBarLen + tagGap + mainTagPlain.length + tagGap + rightBarLen,
            inner
        )
    );

    lines.push(frameLine("", 0, inner));

    // Subtitle
    const subtitlePlain = "Your AI coding companion in the terminal.";
    lines.push(centerLine(THEME.subtitle(subtitlePlain), subtitlePlain.length, inner));

    lines.push(frameLine("", 0, inner));

    // 4-column feature strip
    const features: FeatureItem[] = spacious
        ? [
              { icon: "[ ? ]", color: THEME.ask, title: "Ask", desc: "About your code" },
              { icon: "[ ≡ ]", color: THEME.plan, title: "Plan", desc: "Before you edit" },
              { icon: "[ >_ ]", color: THEME.agent, title: "Agent", desc: "Edit and run" },
              { icon: "[ / ]", color: THEME.commands, title: "Commands", desc: "Stay in control" },
          ]
        : [
              { icon: "[?]", color: THEME.ask, title: "Ask", desc: "About your code" },
              { icon: "[≡]", color: THEME.plan, title: "Plan", desc: "Before you edit" },
              { icon: "[>_]", color: THEME.agent, title: "Agent", desc: "Edit and run" },
              { icon: "[/]", color: THEME.commands, title: "Commands", desc: "Stay in control" },
          ];
    const colGap = xl ? 4 : spacious ? 2 : 1;
    const colWidths = features.map(
        (f) => f.icon.length + 1 + Math.max(f.title.length, f.desc.length)
    );
    const stripWidth =
        colWidths.reduce((sum, w) => sum + w, 0) + colGap * (features.length - 1);

    const topRowColored = features
        .map((f, idx) => {
            const plainLen = f.icon.length + 1 + f.title.length;
            const pad = " ".repeat(Math.max(0, colWidths[idx] - plainLen));
            return f.color(f.icon) + " " + THEME.featureTitle(f.title) + pad;
        })
        .join(" ".repeat(colGap));

    const botRowColored = features
        .map((f, idx) => {
            const indent = " ".repeat(f.icon.length + 1);
            const plainLen = indent.length + f.desc.length;
            const pad = " ".repeat(Math.max(0, colWidths[idx] - plainLen));
            return indent + THEME.featureDesc(f.desc) + pad;
        })
        .join(" ".repeat(colGap));

    lines.push(centerLine(topRowColored, stripWidth, inner));
    lines.push(centerLine(botRowColored, stripWidth, inner));

    lines.push(frameLine("", 0, inner));

    // Bottom motto
    const mottoPlain = "—  Ask freely  •  Plan clearly  •  Build together  —";
    lines.push(centerLine(THEME.motto(mottoPlain), mottoPlain.length, inner));

    lines.push(frameLine("", 0, inner));
    lines.push(THEME.border("╰" + "─".repeat(inner) + "╯"));

    return lines;
}

export function buildCompactBannerLines(
    cols: number,
    username?: string | null
): string[] {
    const resolvedUser = username !== undefined ? username : readUsernameSync();
    const trimmedUser = resolvedUser?.trim() || "";
    const userSuffix =
        trimmedUser && cols >= 36
            ? THEME.motto(" · ") + THEME.tagSathi(trimmedUser.slice(0, 20))
            : "";
    const lines = [
        THEME.code("Code") +
            THEME.sathi("Sathi") +
            "  " +
            THEME.owl("(o,o) >_") +
            userSuffix,
    ];
    if (cols >= 32) {
        lines.push(
            THEME.tagWhite("Your ") +
                THEME.tagSathi("sathi") +
                THEME.tagWhite(" for every bug.")
        );
    }
    const mottoLine =
        cols >= 44
            ? THEME.motto("Ask freely • Plan clearly • Build together")
            : THEME.ask("Ask") +
              THEME.motto(" · ") +
              THEME.plan("Plan") +
              THEME.motto(" · ") +
              THEME.agent("Agent") +
              THEME.motto(" · ") +
              THEME.commands("Cmds");
    lines.push(mottoLine);
    return lines;
}

export function printBanner(username?: string | null): void {
    const cols = process.stdout.columns ?? WIDE_SCENE_WIDTH;
    const rows = process.stdout.rows ?? 24;

    if (cols < SCENE_WIDTH || rows < SCENE_HEIGHT) {
        console.log(buildCompactBannerLines(cols, username).join("\n"));
        return;
    }

    console.log(buildBannerLines(cols, username).join("\n"));
}
