import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type ThemePalette = {
  accent: string;
  text: string;
  muted: string;
  border: string;
  bg: string;
  success: string;
  warning: string;
  error: string;
};

export const THEMES = {
  dark: {
    accent: "cyan",
    text: "white",
    muted: "#9CA3AF",
    border: "gray",
    bg: "#0F1117",
    success: "green",
    warning: "yellow",
    error: "red",
  },
  light: {
    accent: "#0969DA",
    text: "#1F2328",
    muted: "#57606A",
    border: "#8C959F",
    bg: "#FFFFFF",
    success: "#1A7F37",
    warning: "#9A6700",
    error: "#CF222E",
  },
  dracula: {
    accent: "#BD93F9",
    text: "#F8F8F2",
    muted: "#9EA7C4",
    border: "#6272A4",
    bg: "#282A36",
    success: "#50FA7B",
    warning: "#F1FA8C",
    error: "#FF5555",
  },
  nord: {
    accent: "#88C0D0",
    text: "#ECEFF4",
    muted: "#9BA6B8",
    border: "#4C566A",
    bg: "#2E3440",
    success: "#A3BE8C",
    warning: "#EBCB8B",
    error: "#BF616A",
  },
  monokai: {
    accent: "#66D9EF",
    text: "#F8F8F2",
    muted: "#A6A28C",
    border: "#75715E",
    bg: "#272822",
    success: "#A6E22E",
    warning: "#E6DB74",
    error: "#F92672",
  },
  catppuccin: {
    accent: "#CBA6F7",
    text: "#CDD6F4",
    muted: "#9399B2",
    border: "#6C7086",
    bg: "#1E1E2E",
    success: "#A6E3A1",
    warning: "#F9E2AF",
    error: "#F38BA8",
  },
} as const satisfies Record<string, ThemePalette>;

export type ThemeName = keyof typeof THEMES;

export const DEFAULT_THEME: ThemeName = "dark";
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

export const THEME_LABELS: Record<ThemeName, string> = {
  dark: "Dark",
  light: "Light",
  dracula: "Dracula",
  nord: "Nord",
  monokai: "Monokai",
  catppuccin: "Catppuccin",
};

export const THEME_DESCRIPTIONS: Record<ThemeName, string> = {
  dark: "Classic dark terminal palette with cyan accents",
  light: "High-contrast colors for light terminal backgrounds",
  dracula: "Vibrant purple, green, and pink dark palette",
  nord: "Cool arctic blue-gray palette with soft contrast",
  monokai: "Warm retro coding palette with bright syntax hues",
  catppuccin: "Soothing pastel dark palette (Mocha)",
};

export let theme: ThemePalette = THEMES.dark;
export let themeName: ThemeName = DEFAULT_THEME;

export function setTheme(name: ThemeName): void {
  themeName = name;
  theme = THEMES[name];
}

export function getThemeName(): ThemeName {
  return themeName;
}

export function parseThemeName(value: string): ThemeName | null {
  const normalized = value.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!normalized) return null;

  for (const name of THEME_NAMES) {
    if (name.toLowerCase().replace(/[\s_-]+/g, "") === normalized) {
      return name;
    }
    if (
      THEME_LABELS[name].toLowerCase().replace(/[\s_-]+/g, "") === normalized
    ) {
      return name;
    }
  }

  return null;
}

const THEME_CONFIG_VERSION = 1;

type ThemeConfigFile = {
  version: typeof THEME_CONFIG_VERSION;
  theme: ThemeName;
};

export function getThemeConfigPath(): string {
  return path.join(os.homedir(), ".codesathi", "theme.json");
}

function isThemeConfigFile(value: unknown): value is ThemeConfigFile {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === THEME_CONFIG_VERSION &&
    typeof record.theme === "string" &&
    record.theme in THEMES
  );
}

export function readSavedThemeSync(
  filePath: string = getThemeConfigPath()
): ThemeName | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isThemeConfigFile(parsed)) {
      return parsed.theme;
    }
  } catch {
    // Missing or unreadable theme file.
  }
  return null;
}

export function loadSavedThemeSync(
  filePath: string = getThemeConfigPath()
): ThemeName {
  return readSavedThemeSync(filePath) ?? DEFAULT_THEME;
}

export function initThemeFromDisk(
  filePath: string = getThemeConfigPath()
): ThemeName {
  const saved = loadSavedThemeSync(filePath);
  setTheme(saved);
  return saved;
}

export async function saveTheme(
  name: ThemeName,
  filePath: string = getThemeConfigPath()
): Promise<ThemeName> {
  const payload: ThemeConfigFile = {
    version: THEME_CONFIG_VERSION,
    theme: name,
  };
  await fsp.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

  try {
    await fsp.writeFile(tmpPath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fsp.rename(tmpPath, filePath);
  } catch (error) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw error;
  }

  return name;
}
