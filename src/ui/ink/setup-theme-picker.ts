import {
  createElement as h,
  useCallback,
  useState,
  type ReactElement,
} from "react";
import { Box, render, Text, useApp, useWindowSize } from "ink";
import { ChatThemePicker } from "./chat-theme-picker.js";
import {
  DEFAULT_THEME,
  THEME_DESCRIPTIONS,
  THEME_LABELS,
  THEME_NAMES,
  getThemeName,
  setTheme,
  theme,
  type ThemeName,
} from "../theme.js";

export type SetupThemePickerProps = {
  username: string;
  maskedApiKey: string;
  apiKeySourceLabel: string;
  initialTheme?: ThemeName;
  themes?: readonly ThemeName[];
  columns?: number;
  rows?: number;
  onSelect: (name: ThemeName) => void;
  onCancel: () => void;
};

export function SetupThemePicker({
  username,
  maskedApiKey,
  apiKeySourceLabel,
  initialTheme = DEFAULT_THEME,
  themes = THEME_NAMES,
  columns,
  rows,
  onSelect,
  onCancel,
}: SetupThemePickerProps): ReactElement {
  const windowSize = useWindowSize();
  const cols = columns ?? windowSize.columns ?? 80;
  const termRows = rows ?? windowSize.rows ?? 24;
  const [previewTheme, setPreviewTheme] = useState<ThemeName>(initialTheme);
  const { exit } = useApp();

  const handlePreview = useCallback((name: ThemeName) => {
    setTheme(name);
    setPreviewTheme(name);
  }, []);

  const handleSelect = useCallback(
    (name: ThemeName) => {
      setTheme(name);
      setPreviewTheme(name);
      onSelect(name);
      exit();
    },
    [exit, onSelect]
  );

  const handleCancel = useCallback(() => {
    setTheme(initialTheme);
    setPreviewTheme(initialTheme);
    onCancel();
    exit();
  }, [exit, initialTheme, onCancel]);

  const innerWidth = Math.max(24, cols - 6);
  const showPreviewCard = termRows >= 22;

  return h(
    Box,
    {
      flexDirection: "column",
      width: cols,
      height: termRows,
      backgroundColor: theme.bg,
      paddingY: termRows >= 24 ? 1 : 0,
    },
    h(
      Box,
      {
        flexDirection: "column",
        marginX: 1,
        marginBottom: 1,
        paddingX: 1,
      },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, { color: theme.accent, bold: true }, "✳ CodeSathi Setup"),
        h(Text, { color: theme.muted }, "  · step 3 of 3: choose your theme")
      ),
      h(
        Box,
        { flexDirection: "column", marginTop: 1 },
        h(
          Text,
          { wrap: "truncate-end" },
          h(Text, { color: theme.success }, "✔ "),
          h(Text, { color: theme.muted }, "Username: "),
          h(Text, { color: theme.text, bold: true }, username)
        ),
        h(
          Text,
          { wrap: "truncate-end" },
          h(Text, { color: theme.success }, "✔ "),
          h(Text, { color: theme.muted }, "API key:  "),
          h(Text, { color: theme.text }, maskedApiKey),
          h(Text, { color: theme.muted }, ` (${apiKeySourceLabel})`)
        )
      )
    ),
    showPreviewCard
      ? h(
          Box,
          {
            flexDirection: "column",
            borderStyle: "round",
            borderColor: theme.border,
            paddingX: 1,
            marginX: 1,
            marginBottom: 1,
          },
          h(
            Text,
            { wrap: "truncate-end" },
            h(Text, { color: theme.accent, bold: true }, `Preview: ${THEME_LABELS[previewTheme]}`),
            h(Text, { color: theme.muted }, `  — ${THEME_DESCRIPTIONS[previewTheme]}`)
          ),
          h(
            Box,
            { flexDirection: "row", gap: 2, width: innerWidth, marginTop: 1 },
            h(Text, { color: theme.text }, "Sample text"),
            h(Text, { color: theme.success }, "✔ success"),
            h(Text, { color: theme.warning }, "⚠ warning"),
            h(Text, { color: theme.error }, "✗ error")
          )
        )
      : null,
    h(ChatThemePicker, {
      themes,
      currentTheme: initialTheme,
      cols,
      rows: termRows,
      onPreview: handlePreview,
      onSelect: handleSelect,
      onCancel: handleCancel,
    })
  );
}

export async function runSetupThemePickerInk(options: {
  username: string;
  maskedApiKey: string;
  apiKeySourceLabel: string;
  initialTheme?: ThemeName;
  themes?: readonly ThemeName[];
}): Promise<ThemeName | null> {
  const restoreTheme = getThemeName();
  const initialTheme = options.initialTheme ?? restoreTheme;
  setTheme(initialTheme);
  let result: ThemeName | null = null;

  const instance = render(
    h(SetupThemePicker, {
      ...options,
      initialTheme,
      onSelect: (name) => {
        result = name;
      },
      onCancel: () => {
        result = null;
      },
    }),
    {
      exitOnCtrlC: false,
      alternateScreen: true,
    }
  );

  await instance.waitUntilExit();
  if (result === null) {
    setTheme(restoreTheme);
  }
  // Ink calls stdin.unref() on exit; re-ref when handing off to subsequent screens.
  if (process.stdin.isTTY && typeof process.stdin.ref === "function") {
    process.stdin.ref();
  }
  return result;
}
